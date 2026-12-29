import assert from "node:assert/strict"
import test from "node:test"
import { evaluateView } from "./character-view-test.mjs"

const { ViewCharacter, bindRoles, materialTable, sourcePixels } = evaluateView()
const ramp = (id, material, start, count = 6) => [
    id,
    {
        id,
        name: id,
        material,
        colors: [[0, 0, 0, 0], ...Array.from({ length: count }, (_, i) => [start + i, 2, 3, 255])],
    },
]
const palettes = new Map([
    ramp("blue", "cloth", 10),
    ramp("steel", "metal", 20),
    ramp("brass", "metal", 30),
    ramp("original", null, 40),
    ramp("unrelated", null, 50),
])
const item = {
    id: "sword",
    materials: [
        { name: "Blade", material: "metal", palette: "steel", variants: ["original"] },
        { name: "Guard", material: "metal", palette: "steel", variants: [] },
    ],
}

test("two metal channels rank metal first, scope local colors and change independently", (t) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "document")
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, "document", descriptor)
        else delete globalThis.document
    })
    const selects = item.materials.map(() => ({
        addEventListener(event, handler) {
            assert.equal(event, "change")
            this.change = handler
        },
    }))
    const panel = { dataset: {}, querySelector: (selector) => selects[Number(selector.match(/\d+/)[0])] }
    globalThis.document = {
        createElement(tag) {
            assert.equal(tag, "fieldset")
            return panel
        },
    }
    const view = Object.create(ViewCharacter.prototype)
    let mounted,
        previews = 0
    Object.assign(view, {
        selectedSlot: "weapon",
        parts: { weapon: "sword" },
        colors: { weapon: ["steel", "steel"] },
        palettes,
        shadowRoot: { querySelector: () => null },
        paletteItem: () => item,
        slotRecord: () => ({ name: "Weapon" }),
        required: () => ({
            before(value) {
                mounted = value
            },
        }),
        updatePalettes() {},
        updatePreview() {
            previews++
        },
    })
    view.updatePalettePanel()
    assert.equal(mounted, panel)
    assert.deepEqual(
        [...panel.innerHTML.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map((m) => m[1]),
        ["Palette", "Colors"],
    )
    assert.match(panel.innerHTML, /aria-label="Weapon: Blade palette"/)
    assert.match(panel.innerHTML, /aria-label="Weapon: Guard palette"/)
    assert.match(panel.innerHTML, /<widget-animation-preview data-palette="1"/)
    assert.ok(panel.innerHTML.indexOf('label="Metal"') < panel.innerHTML.indexOf('label="Cloth"'))
    assert.doesNotMatch(panel.innerHTML, /unrelated/)
    assert.equal(panel.innerHTML.match(/value="original"/g).length, 1)
    assert.deepEqual(
        selects.map((s) => s.value),
        ["steel", "steel"],
    )
    selects[1].value = "blue"
    selects[1].change()
    assert.deepEqual(view.colors.weapon, ["steel", "blue"])
    selects[0].value = "original"
    selects[0].change()
    assert.deepEqual(view.colors.weapon, ["original", "blue"])
    assert.equal(previews, 2)
    selects[1].value = "original"
    assert.throws(() => selects[1].change(), /incompatible/)
})

test("role bytes preserve repeated RGB, fixed pixels, opacity and roles across different layer palettes", () => {
    for (const reversed of [false, true]) {
        const image = {
            width: 4,
            height: 1,
            indices: new Uint8Array([0, 1, 2, 3]),
            palette: [
                [20, 2, 3, 0],
                [20, 2, 3, 127],
                [20, 2, 3, 255],
                [20, 2, 3, 255],
            ],
        }
        bindRoles(image, { id: "sheet", mask: 0, roles: reversed ? [1, 16, 2, 0] : [1, 0, 2, 16] }, item, palettes)
        assert.deepEqual(
            [...sourcePixels(image, materialTable(item, ["steel", "steel"], palettes))],
            image.palette.flat(),
        )
        const colors = materialTable(item, ["brass", "blue"], palettes)
        assert.deepEqual(
            [...sourcePixels(image, colors)],
            [20, 2, 3, 0, reversed ? 10 : 30, 2, 3, 127, reversed ? 30 : 10, 2, 3, 255, 20, 2, 3, 255],
        )
    }
})

test("all 256 packed values are usable, independent of transparency", () => {
    const ramps = new Map([ramp("one", "wood", 0, 16), ramp("two", "cloth", 50, 16)])
    const full = { id: "full", materials: Array.from({ length: 16 }, () => ({ palette: "one", variants: [] })) }
    const image = {
        width: 256,
        height: 1,
        indices: Uint8Array.from({ length: 256 }, (_, i) => i),
        palette: Array.from({ length: 256 }, (_, i) => [i % 16, 2, 3, 255]),
    }
    bindRoles(image, { id: "all", mask: 0, roles: [...image.indices].flatMap((i) => [i, i]) }, full, ramps)
    const table = materialTable(full, Array(16).fill("two"), ramps)
    assert.deepEqual([...sourcePixels(image, table)].slice(-4), [65, 2, 3, 255])
    assert.deepEqual([...sourcePixels(image, table)].slice(0, 4), [50, 2, 3, 255])
})

test("invalid roles, masks and unrelated local overrides fail instead of guessing", () => {
    const image = { palette: [[20, 2, 3, 255]] }
    for (const roles of [[], [0], [1, 0], [0, 32], [0, 6], [0, 1], [0, 0, 0, 0]])
        assert.throws(() => bindRoles(image, { id: "bad", mask: 0, roles }, item, palettes), /invalid/)
    assert.throws(() => bindRoles(image, { id: "mask", mask: 1, roles: [0, 0] }, item, palettes), /invalid/)
    assert.throws(() => materialTable(item, ["unrelated", "blue"], palettes), /invalid palette/)
})
