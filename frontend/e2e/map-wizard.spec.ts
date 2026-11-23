import { expect, test, type Page } from '@playwright/test'
import { menu } from './menu'

// The map wizard on a circuit with no coordinates at all: find the site, lay
// it out, place an element by hand, bend a line, and take a map length. No
// basemap, so nothing here reaches for a tile server or a geocoder.
async function campusOnTheMap(page: Page) {
  await page.addInitScript(() => {
    localStorage.clear()
    localStorage.setItem('opendss-designer.basemap', 'none')
  })
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).opendssDesigner)
  await menu(page, 'File', 'Samples', 'Installation campus')
  await expect(page.locator('.react-flow__node[data-id="brk_f1"]')).toBeVisible()
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await page.waitForFunction(() => !!(window as any).opendssDesigner.map)
}

const state = (page: Page) => page.evaluate(() => {
  const s = (window as any).opendssDesigner.circuit.getState()
  return {
    crs: s.crs as string | null,
    geo: Object.fromEntries(s.nodes.filter((n: any) => n.data.geo).map((n: any) => [n.id, n.data.geo])),
    routes: Object.fromEntries(s.edges.filter((e: any) => e.data?.geometry?.length).map((e: any) => [e.id, e.data.geometry])),
    line: s.edges.find((e: any) => e.id === 'ln_f1').data.params,
  }
})

async function at(page: Page, id: string) {
  const p = await page.evaluate((id) => (window as any).opendssDesigner.map.screenOf(id), id)
  expect(p).not.toBeNull()
  return p as { x: number; y: number }
}

test('map wizard: site, auto layout, place by hand, bend a line, take its map length', async ({ page }) => {
  await campusOnTheMap(page)
  await expect(page.locator('.geo-empty')).toContainText('Nothing in this circuit has coordinates yet')
  await page.getByRole('button', { name: 'Open the map wizard' }).click()
  const wizard = page.getByRole('complementary', { name: 'Map wizard' })

  // 1. the site, typed in
  await wizard.getByLabel('Latitude, longitude').fill('33.4242, -111.9281')
  await wizard.getByRole('button', { name: 'Go', exact: true }).click()
  await expect(wizard).toContainText('Site: 33.42420, -111.92810')
  await wizard.getByRole('button', { name: 'Next: place the circuit' }).click()

  // 2. auto layout from the one-line: latitude/longitude around the site
  await wizard.getByRole('button', { name: /^Lay out \d+ not placed$/ }).click()
  await expect(wizard.getByRole('button', { name: 'Everything is placed' })).toBeDisabled()
  let s = await state(page)
  expect(s.crs).toBe('EPSG:4326')
  expect(Object.keys(s.geo)).toContain('bus_hosp')
  for (const g of Object.values(s.geo) as { x: number; y: number }[]) {
    expect(Math.abs(g.x - -111.9281)).toBeLessThan(0.05)
    expect(Math.abs(g.y - 33.4242)).toBeLessThan(0.05)
  }
  await expect(page.locator('.geo-status')).toContainText('WGS 84')

  // take one off and place it again by clicking the map
  await wizard.getByText(/^Placed \(\d+\)/).click()
  await wizard.getByRole('list', { name: 'Placed' }).locator('li', { hasText: 'HOSPITAL MV' })
    .getByRole('button', { name: 'Remove' }).click()
  const notPlaced = wizard.getByRole('list', { name: 'Not placed' })
  await notPlaced.getByRole('button', { name: /HOSPITAL MV/ }).click()
  await expect(wizard).toContainText('Click where HOSPITAL MV goes')
  const box = (await page.locator('canvas.geo-canvas').boundingBox())!
  await page.mouse.click(box.x + 120, box.y + box.height - 80)
  await expect(notPlaced.locator('li')).toHaveCount(0)
  s = await state(page)
  expect(s.geo.bus_hosp).toBeTruthy()

  // bend the feeder: double-click it midway
  const a = await at(page, 'brk_f1')
  const b = await at(page, 'bus_hosp')
  await page.mouse.dblclick((a.x + b.x) / 2, (a.y + b.y) / 2)
  s = await state(page)
  expect(s.routes.ln_f1).toHaveLength(1)

  // 3. lengths: the map distance replaces the entered 1.2 km, in km
  await wizard.getByRole('button', { name: 'Next: check lengths' }).click()
  const table = wizard.getByRole('table', { name: 'Line lengths' })
  await expect(table.locator('tr', { hasText: 'F1-MAIN' })).toContainText('1.20 km')
  await table.getByLabel('Use the map length for F1-MAIN').check()
  await wizard.getByRole('button', { name: 'Use the map length for 1 line' }).click()
  s = await state(page)
  expect(s.line.units).toBe('km')
  expect(s.line.length).not.toBe(1.2)

  // one undo takes the length back
  await page.keyboard.press('Control+z')
  s = await state(page)
  expect(s.line.length).toBe(1.2)
})

test('map wizard: lay out from the line lengths, and clear it all again', async ({ page }) => {
  await campusOnTheMap(page)
  await menu(page, 'View', 'Map wizard…')
  const wizard = page.getByRole('complementary', { name: 'Map wizard' })
  await wizard.getByLabel('Latitude, longitude').fill('51.5, -0.12')
  await wizard.getByRole('button', { name: 'Go', exact: true }).click()
  await wizard.getByRole('button', { name: 'Next: place the circuit' }).click()
  await wizard.getByLabel('from the line lengths').check()
  await wizard.getByRole('button', { name: /^Lay out \d+ not placed$/ }).click()
  await expect(wizard.getByRole('button', { name: 'Everything is placed' })).toBeDisabled()

  // the feeder's ends are about its 1.2 km apart
  await wizard.getByRole('button', { name: 'Next: check lengths' }).click()
  const row = wizard.getByRole('table', { name: 'Line lengths' }).locator('tr', { hasText: 'F1-MAIN' })
  const mapCell = await row.locator('td').nth(3).textContent()
  const km = Number(/([\d.]+) km/.exec(mapCell ?? '')?.[1])
  expect(km).toBeGreaterThan(0.9)
  expect(km).toBeLessThan(1.5)

  await wizard.getByRole('tab', { name: '2 Place' }).click()
  await wizard.getByRole('button', { name: 'Clear coordinates' }).click()
  await wizard.getByRole('button', { name: 'Clear', exact: true }).click()
  expect(Object.keys((await state(page)).geo)).toHaveLength(0)
})

test('map wizard waits for the base case while a scenario is open', async ({ page }) => {
  await campusOnTheMap(page)
  await page.evaluate(() => (window as any).opendssDesigner.circuit.getState().addScenario('Outage', ''))
  await menu(page, 'View', 'Map wizard…')
  const wizard = page.getByRole('complementary', { name: 'Map wizard' })
  await expect(wizard).toContainText('Coordinates belong to the base case')
  await wizard.getByRole('button', { name: 'Return to base case' }).click()
  await expect(wizard.getByRole('tab', { name: '1 Site' })).toBeVisible()
})
