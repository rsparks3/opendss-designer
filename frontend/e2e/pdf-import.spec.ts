import { expect, test, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { jsPDF } from 'jspdf'
import { menu } from './menu'

/** A small one-line as a drawing set would have it, on a B-size sheet:
 *  a main bus fed through a main breaker, two feeders to panels, and a
 *  third through a transformer to a panel bus with two feeders of its own.
 *  Inches throughout. */
function drawingPdf(opts: { lostLead?: boolean } = {}): string {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'in', format: [17, 11] })
  doc.setLineWidth(0.02)
  const breaker = (x: number, y: number) => {
    // An arc bulging right across a 0.2 in gap.
    const k = 0.1 * 0.5523
    doc.lines([[k * 2, 0, 0.1 * 2, 0.1 - k, 0.1 * 2, 0.1], [0, k, -(0.2 - k * 2), 0.1, -0.2, 0.1]], x, y, [0.5, 1], 'S', false)
  }
  const winding = (x: number, y: number, up: boolean) => {
    for (const side of [-1, 1]) {
      const cx = x + side * 0.09
      const s = up ? -1 : 1
      const k = 0.09 * 0.5523
      doc.lines([[0, s * k, 0.09 - k, s * 0.09, 0.09, s * 0.09], [k, 0, 0.09, -s * (0.09 - k), 0.09, -s * 0.09]], cx - 0.09, y, [1, 1], 'S', false)
    }
  }
  const feeder = (x: number, y0: number, name: string) => {
    doc.line(x, y0, x, y0 + 0.35)
    breaker(x, y0 + 0.35)
    doc.line(x, y0 + 0.55, x, y0 + 1.2)
    doc.triangle(x, y0 + 1.2, x - 0.045, y0 + 1.02, x + 0.045, y0 + 1.02, 'F')
    doc.setFontSize(9)
    doc.text(name, x + 0.04, y0 + 2.0, { angle: 90 })
  }
  // Supply, main breaker, main bus.
  doc.line(7, 1.2, 7, 1.7)
  breaker(7, 1.7)
  doc.line(7, 1.9, 7, 2.4)
  doc.setLineWidth(0.04)
  doc.line(3, 2.4, 12, 2.4)
  doc.setLineWidth(0.02)
  feeder(4, 2.4, 'PANEL-L1')
  if (opts.lostLead) {
    // The same feeder, with its lead stopping short of the bus: what a
    // scan does to a faint line.
    doc.line(5, 2.65, 5, 3.1)
    breaker(5, 3.1)
    doc.line(5, 3.3, 5, 3.9)
    doc.triangle(5, 3.9, 4.955, 3.72, 5.045, 3.72, 'F')
    doc.setFontSize(9)
    doc.text('PANEL-L2', 5.04, 4.7, { angle: 90 })
  } else feeder(5, 2.4, 'PANEL-L2')
  // Transformer feeder to a panel bus.
  doc.line(10, 2.4, 10, 2.75)
  breaker(10, 2.75)
  doc.line(10, 2.95, 10, 3.4)
  winding(10, 3.4, false)
  doc.setFontSize(9)
  doc.text('T-A 75 kVA', 10.35, 3.75)
  doc.text('480-208Y/120', 10.35, 3.92)
  winding(10, 4.2, true)
  doc.line(10, 4.2, 10, 4.7)
  doc.text('PANEL-A', 10.2, 4.62)
  doc.line(9, 4.7, 11.5, 4.7)
  feeder(9.4, 4.7, 'PANEL-A1')
  feeder(11, 4.7, 'PANEL-A2')
  // Things a real sheet has that are not the one-line.
  doc.setFontSize(14)
  doc.text('POWER ONE-LINE DIAGRAM', 6, 8.6)
  doc.line(6, 8.68, 9.1, 8.68)
  doc.rect(14.2, 0.5, 2.3, 10)
  doc.text('E-600', 14.9, 9.8)
  const file = join(tmpdir(), `oneline-${process.pid}-${Date.now()}.pdf`)
  writeFileSync(file, Buffer.from(doc.output('arraybuffer')))
  return file
}

async function openWizard(page: Page, file: string) {
  await page.goto('/')
  const chooser = page.waitForEvent('filechooser')
  await menu(page, 'File', 'Import from', 'One-line from a PDF…')
  await page.getByRole('button', { name: 'Choose a PDF…' }).click()
  await (await chooser).setFiles(file)
  await expect(page.getByText('1 page', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByTestId('pdf-region').locator('img')).toBeVisible()
}

/** Drag a box over the left of the sheet, leaving the title block out. */
async function markRegion(page: Page) {
  const box = (await page.getByTestId('pdf-region').boundingBox())!
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.06)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4, { steps: 3 })
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.72, { steps: 3 })
  await page.mouse.up()
  await expect(page.locator('.pdf-region')).toBeVisible()
}

test.describe('one-line from a PDF', () => {
  test('reads a drawing, lets it be checked, and builds the circuit over the scan', async ({ page }) => {
    test.setTimeout(120_000)
    await openWizard(page, drawingPdf())
    await markRegion(page)
    await page.getByRole('button', { name: 'Read the drawing' }).click()
    await expect(page.getByRole('button', { name: 'Create one-line' })).toBeVisible({ timeout: 90_000 })

    // What was read, said before anything is built.
    await expect(page.locator('.pdf-wizard .library-note')).toContainText('2 buses, 6 breakers, 1 transformers')
    await expect(page.locator('.pdf-wizard .library-note')).toContainText('4 feeders')
    const kinds = await page.locator('.pdf-table tbody tr select').evaluateAll((els) => els.map((e) => (e as HTMLSelectElement).value))
    expect(kinds.filter((k) => k === 'bus')).toHaveLength(2)
    expect(kinds.filter((k) => k === 'transformer')).toHaveLength(1)
    // The lettering was read: the transformer's rating came off the sheet.
    const names = await page.locator('.pdf-table tbody tr td:nth-child(3) input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
    expect(names).toContain('PANEL-A')
    expect(names).toContain('T-A')
    await expect(page.getByLabel('kVA of T-A')).toHaveValue('75')

    // A correction made here is what gets built.
    await page.getByLabel('kVA of T-A').fill('112.5')
    await page.getByRole('button', { name: 'Create one-line' }).click()
    await expect(page.locator('.react-flow__node-busbar')).toHaveCount(2)
    await expect(page.locator('.react-flow__node-breaker')).toHaveCount(6)
    await expect(page.locator('.react-flow__node-transformer')).toHaveCount(1)
    await expect(page.locator('.react-flow__node-load')).toHaveCount(4)
    await expect(page.locator('img.underlay-layer')).toBeVisible()
    const built = await page.evaluate(() => {
      const el = document.querySelector('.react-flow__node-transformer') as HTMLElement
      return el.innerText
    })
    expect(built).toContain('T-A')
    await page.locator('.react-flow__node-transformer').click()
    await expect(page.locator('input[value="112.5"]').first()).toBeVisible()

    // The scan can be faded or taken away; the drawing stays.
    await menu(page, 'View', 'Underlay', 'Remove')
    await expect(page.locator('img.underlay-layer')).toHaveCount(0)
    await expect(page.locator('.react-flow__node-breaker')).toHaveCount(6)
  })

  test('lays a page behind the canvas to trace by hand', async ({ page }) => {
    await openWizard(page, drawingPdf())
    await page.getByRole('button', { name: 'Trace by hand' }).click()
    await expect(page.locator('img.underlay-layer')).toBeVisible()
    await expect(page.locator('.react-flow__node')).toHaveCount(0)
    // Hidden, not removed.
    await menu(page, 'View', 'Underlay', 'Show')
    await expect(page.locator('img.underlay-layer')).toHaveCount(0)
    await menu(page, 'View', 'Underlay', 'Show')
    await expect(page.locator('img.underlay-layer')).toBeVisible()
  })
})

test.describe('after the reading', () => {
  test('offers to repair what would stop the circuit solving, and it then solves', async ({ page }) => {
    test.setTimeout(120_000)
    await openWizard(page, drawingPdf({ lostLead: true }))
    await markRegion(page)
    await page.getByRole('button', { name: 'Read the drawing' }).click()
    await expect(page.getByRole('button', { name: 'Create one-line' })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: 'Create one-line' }).click()

    // The fix step: the breaker whose lead was lost, and the bus to wire it to.
    const fixes = page.locator('.pdf-fixes li')
    await expect(fixes.first()).toContainText('is not connected on its supply side')
    await expect(fixes.first()).toContainText('Wire it to bus MSB')
    await expect(fixes.first().getByRole('checkbox')).toBeChecked()
    await page.getByRole('button', { name: 'Apply 1 fix' }).click()
    await expect(page.locator('.pdf-wizard .library-note')).toContainText('Nothing here stops the circuit solving')
    await page.getByRole('button', { name: 'Finish', exact: true }).click()

    await expect(page.locator('.react-flow__node-breaker')).toHaveCount(6)
    await expect(page.locator('.problems-list li.error')).toHaveCount(0)
    await expect(page.locator('.solve-btn')).toBeEnabled()
  })

  test('the fix step can be skipped, and a problem clicked brings its element into view', async ({ page }) => {
    test.setTimeout(120_000)
    await openWizard(page, drawingPdf({ lostLead: true }))
    await markRegion(page)
    await page.getByRole('button', { name: 'Read the drawing' }).click()
    await expect(page.getByRole('button', { name: 'Create one-line' })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: 'Create one-line' }).click()
    await page.getByRole('button', { name: 'Skip fixes' }).click()
    const problem = page.locator('.problems-list li.error').first()
    await expect(problem).toContainText('is not connected')

    // Zoom right in on the far corner, so the element is off screen.
    const pane = page.locator('.react-flow__pane')
    const box = (await pane.boundingBox())!
    await page.mouse.move(box.x + box.width - 30, box.y + box.height - 30)
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -400)
    const inView = async () =>
      page.evaluate(() => {
        const el = document.querySelector('.react-flow__node.selected')
        const host = document.querySelector('.react-flow')!.getBoundingClientRect()
        if (!el) return false
        const r = el.getBoundingClientRect()
        return r.left >= host.left && r.right <= host.right && r.top >= host.top && r.bottom <= host.bottom
      })
    await problem.click()
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1)
    await expect.poll(inView, { timeout: 5000 }).toBe(true)
  })

  test('the scan is shown, hidden, moved and resized from the canvas', async ({ page }) => {
    await openWizard(page, drawingPdf())
    await page.getByRole('button', { name: 'Trace by hand' }).click()
    const scan = page.locator('img.underlay-layer')
    await expect(scan).toBeVisible()
    await page.getByRole('button', { name: 'Hide the scan behind the drawing' }).click()
    await expect(scan).toHaveCount(0)
    await page.getByRole('button', { name: 'Show the scan behind the drawing' }).click()
    await expect(scan).toBeVisible()

    await page.getByRole('button', { name: 'Move and resize the scan' }).click()
    const frame = page.getByTestId('underlay-edit')
    await expect(frame).toBeVisible()
    const before = (await frame.boundingBox())!
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
    await page.mouse.down()
    await page.mouse.move(before.x + before.width / 2 + 80, before.y + before.height / 2 + 40, { steps: 5 })
    await page.mouse.up()
    const moved = (await frame.boundingBox())!
    expect(moved.x - before.x).toBeCloseTo(80, -1)
    expect(moved.y - before.y).toBeCloseTo(40, -1)
    expect(moved.width).toBeCloseTo(before.width, 0)

    // A corner makes it smaller, in proportion, about the opposite corner.
    const grip = (await page.getByTestId('underlay-grip-nw').boundingBox())!
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(grip.x + 120, grip.y + 60, { steps: 5 })
    await page.mouse.up()
    const sized = (await frame.boundingBox())!
    expect(sized.width).toBeLessThan(moved.width - 60)
    expect(sized.width / sized.height).toBeCloseTo(moved.width / moved.height, 1)
    expect(sized.x + sized.width).toBeCloseTo(moved.x + moved.width, 0)

    // Done: it goes back behind the drawing, where it was left. One undo
    // per drag.
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(frame).toHaveCount(0)
    await expect(scan).toBeVisible()
    await page.getByRole('button', { name: /Undo/ }).click()
    await page.getByRole('button', { name: 'Move and resize the scan' }).click()
    expect((await frame.boundingBox())!.width).toBeCloseTo(moved.width, 0)
  })
})

test.describe('drawing sheet', () => {
  test('puts a sample on a titled sheet and writes a PDF the size of the paper', async ({ page }) => {
    await page.goto('/')
    await menu(page, 'File', 'Samples', 'Demo substation')
    await expect(page.locator('.react-flow__node').first()).toBeVisible()
    await menu(page, 'File', 'Export', 'Drawing sheet (PDF)…')
    await expect(page.getByAltText('Preview of the sheet')).toBeVisible()
    await page.getByLabel('Organisation').fill('Example Engineering')
    await page.getByLabel('Sheet number').fill('E-600')
    await page.getByLabel('Paper').selectOption('ANSI B (11 × 17 in)')
    await page.getByLabel('Notes, one per line (numbered as printed)').fill('ALL CONDUCTORS COPPER.\nVERIFY IN FIELD.')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF' }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/E-600\.pdf$/)
    const bytes = readFileSync((await file.path())!)
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
    // 17 × 11 inches, in points.
    const media = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(bytes.toString('latin1'))
    expect(media).not.toBeNull()
    expect(Number(media![1])).toBeCloseTo(1224, 0)
    expect(Number(media![2])).toBeCloseTo(792, 0)

    // The settings stay with the project for the next issue.
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await menu(page, 'File', 'Export', 'Drawing sheet (PDF)…')
    await expect(page.getByLabel('Sheet number')).toHaveValue('E-600')
    await expect(page.getByLabel('Organisation')).toHaveValue('Example Engineering')
  })

  test('a transfer switch is placed and thrown from the canvas menu', async ({ page }) => {
    await page.goto('/')
    const pane = page.locator('.react-flow__pane')
    await pane.click({ button: 'right', position: { x: 400, y: 300 } })
    await page.getByRole('button', { name: 'Add transfer switch here' }).click()
    await expect(page.locator('.react-flow__node-breaker')).toHaveCount(2)
    await expect(page.locator('.react-flow__node-zone')).toContainText('ATS-1')
    await expect(page.locator('.react-flow__node-breaker').filter({ hasText: 'ATS-1-E' })).toContainText('OPEN')
    await page.locator('.react-flow__node-breaker').filter({ hasText: 'ATS-1-N' }).click({ button: 'right' })
    await page.getByRole('button', { name: 'Transfer ATS-1 to emergency' }).click()
    await expect(page.locator('.react-flow__node-breaker').filter({ hasText: 'ATS-1-N' })).toContainText('OPEN')
    await expect(page.locator('.react-flow__node-breaker').filter({ hasText: 'ATS-1-E' })).toContainText('closed')
  })
})
