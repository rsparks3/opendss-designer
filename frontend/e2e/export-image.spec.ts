import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { menu } from './menu'
import { expect, test, type Page } from '@playwright/test'

const fixturePath = fileURLToPath(
  new URL('../../tests/fixtures/full-circuit.oneline.json', import.meta.url),
)
const fixture = JSON.parse(readFileSync(fixturePath, 'utf-8'))

async function openWithFixture(page: Page) {
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).opendssDesigner)
  await page.evaluate(
    (c) => (window as any).opendssDesigner.circuit.getState().loadCircuit(c),
    fixture,
  )
  await expect(page.locator('.react-flow__node')).toHaveCount(fixture.nodes.length)
}

async function downloadFrom(page: Page, kind: 'SVG' | 'PNG') {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    menu(page, 'File', 'Export', `Image (${kind})`),
  ])
  const path = await download.path()
  if (!path) throw new Error('no download path')
  return { name: download.suggestedFilename(), bytes: readFileSync(path) }
}

// A drawing that only exists on screen cannot go into a report. The SVG has
// to be the real thing -- native paths and text, not a screenshot in a
// wrapper -- and it has to carry whatever overlay was on when it was made.
test('SVG export is a native vector drawing carrying the active overlay', async ({ page }) => {
  await openWithFixture(page)
  await page.evaluate(() => {
    const store = (window as any).opendssDesigner.circuit.getState()
    store.updateEdgeParams('e4', { phases: 1, phasing: 'B' })
    // e4b (LN2) runs in parallel with e4 into the same lateral.
    store.updateEdgeParams('e4b', { phases: 1, phasing: 'B', linecode: '' })
    store.updateNodeParams('n_xfmr', { rotation: 90 })
    // Something selected: the export must not carry the editor's blue outline.
    store.selectOnly('edge', 'e1')
  })
  await page.getByLabel('Overlay', { exact: true }).selectOption('phases')
  await expect(page.locator('.phase-badge').first()).toBeVisible()
  // Zoomed and panned: the export must not depend on the view.
  await page.locator('.react-flow__controls-zoomout').click()
  await page.locator('.react-flow__controls-zoomout').click()

  const { name, bytes } = await downloadFrom(page, 'SVG')
  expect(name).toBe('schema-fixture-phases.svg')
  const svg = bytes.toString('utf-8')

  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
  // Nothing is a screenshot, nothing leans on the app's stylesheet.
  expect(svg).not.toContain('foreignObject')
  expect(svg).not.toContain('class=')
  // One path per edge, with its colour: the B lateral in B blue.
  const paths = svg.match(/<path /g) ?? []
  expect(paths.length).toBeGreaterThanOrEqual(fixture.edges.length)
  expect(svg).toMatch(/<path d="[^"]*" fill="none" stroke="rgb\(21, 101, 192\)" stroke-width="2.5"/)
  // Symbols come through as SVG (the transformer's circles), rotated.
  expect(svg).toContain('<circle')
  expect(svg).toMatch(/<g transform="rotate\(90 /)
  // Labels and chips are text, not pixels.
  expect(svg).toContain('>LN1</text>')
  expect(svg).toContain('>B</text>')
  expect(svg).toContain('>T1</text>')
  // Legend and caption frame the drawing.
  expect(svg).toContain('>Two-phase</text>')
  expect(svg).toMatch(/schema-fixture · Phases overlay · \d{4}-\d{2}-\d{2}<\/text>/)
  // The selection was dropped before the drawing was read.
  expect(svg).not.toContain('rgb(25, 118, 210)')
  // Selection stays cleared in the editor too.
  expect(await page.locator('.react-flow__edge.selected').count()).toBe(0)
})

test('PNG export rasterises the same drawing at 2x', async ({ page }) => {
  await openWithFixture(page)
  const solve = page.getByRole('button', { name: /Solve/ })
  await solve.click()
  await expect(page.locator('.result-badge').first()).toBeVisible({ timeout: 20_000 })

  const { name, bytes } = await downloadFrom(page, 'PNG')
  expect(name).toBe('schema-fixture-voltage.png')
  // PNG signature, then IHDR width/height as big-endian 32-bit ints.
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  expect(width).toBeGreaterThan(800)
  expect(height).toBeGreaterThan(400)
  expect(bytes.length).toBeGreaterThan(20_000)

  const { bytes: svgBytes } = await downloadFrom(page, 'SVG')
  const svg = svgBytes.toString('utf-8')
  const [, w, h] = /<svg [^>]*width="([\d.]+)" height="([\d.]+)"/.exec(svg) ?? []
  expect(width).toBe(Math.ceil(Number(w) * 2))
  expect(height).toBe(Math.ceil(Number(h) * 2))
  // The voltage legend and badges made it in.
  expect(svg).toContain('>0.95–1.05 pu</text>')
  expect(svg).toMatch(/>1\.\d{3} pu</)
})

// With the project's sheet flag on, an export is a plotted drawing: a
// double border and a title block carrying the study, circuit and date.
test('exports go on a bordered sheet with a title block when the project asks', async ({ page }) => {
  await openWithFixture(page)
  await menu(page, 'File', 'Project properties…')
  const props = page.getByRole('dialog', { name: 'Project properties' })
  const tick = props.getByLabel('Sheet border and title block on exported images')
  await expect(tick).not.toBeChecked()
  await tick.check()
  await props.getByRole('button', { name: 'Close' }).click()

  const { bytes } = await downloadFrom(page, 'SVG')
  const svg = bytes.toString('utf-8')
  expect(svg).toContain('>Schema fixture study</text>')
  expect(svg).toContain('Peak load</text>')
  expect(svg).toContain('A. Engineer</text>')
  expect(svg).toContain('Example Utility</text>')
  expect(svg).toContain('schema-fixture</text>')
  expect(svg).toMatch(/Voltages overlay \(not solved\)<\/text>/)
  expect(svg).toMatch(/OpenDSS Designer \d/)
  expect(svg).toMatch(/\d{4}-\d{2}-\d{2}<\/text>/)
  // Two border rectangles and the block's own, all unfilled strokes.
  expect((svg.match(/<rect [^>]*fill="none" stroke="#333"/g) ?? []).length).toBeGreaterThanOrEqual(2)
  // The caption line moved into the block.
  expect(svg).not.toMatch(/schema-fixture · Voltages overlay/)

  // Untick it and the export is the plain drawing again.
  await page.evaluate(() => {
    const s = (window as any).opendssDesigner.circuit.getState()
    s.setStudy({ ...s.study, sheet: false })
  })
  const plain = (await downloadFrom(page, 'SVG')).bytes.toString('utf-8')
  expect(plain).not.toContain('>Schema fixture study</text>')
  expect(plain).toMatch(/schema-fixture · Voltages overlay/)

  // A PNG of the sheet, kept for a look.
  await page.evaluate(() => {
    const s = (window as any).opendssDesigner.circuit.getState()
    s.setStudy({ ...s.study, sheet: true })
  })
  const [download] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Export', 'Image (PNG)')])
  await download.saveAs('test-results/sheet-export.png')
})
