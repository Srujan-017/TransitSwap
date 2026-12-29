import { test, expect, type Page } from "@playwright/test"

/** The upgrade plan's features in a real browser, against the real servers (see playwright.config.ts). */

const nextMonday = () => {
  const day = new Date()
  day.setDate(day.getDate() + ((8 - day.getDay()) % 7 || 7))
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`
}
/** Plans a demo trip on a clear Monday, as a guest. */
async function plan(page: Page, trip = "Silk Board → Majestic", time = "08:45", profile?: string) {
  await page.goto("/plan")
  await page.getByRole("group", { name: "Demo trips" }).getByRole("button", { name: trip }).click()
  if (profile) await page.getByRole("button", { name: profile, exact: true }).click()
  await page.getByText("Depart at", { exact: true }).click()
  await page.locator("#trip-date").fill(nextMonday())
  await page.locator("#trip-time").fill(time)
  await page.getByRole("button", { name: /Demo options/ }).click()
  await page.getByRole("button", { name: "Clear", exact: true }).click()
  await page.getByRole("button", { name: "Find Routes" }).click()
  await expect(page.getByRole("button", { name: "Start Journey" })).toBeVisible({ timeout: 40_000 })
}

test("a bus-stop survey: a large phone photo is shrunk before it is sent, and the draft survives a reload", async ({ page }) => {
  await page.goto("/register")
  await page.getByLabel("Full name").fill("Survey Tester")
  await page.getByLabel("Email address").fill(`survey.${Date.now()}@example.com`)
  await page.getByLabel("Password", { exact: true }).fill("TestPassword123")
  await page.getByLabel("Confirm password").fill("TestPassword123")
  await page.getByRole("button", { name: "Create Account" }).click()
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 })

  await page.goto("/field/stop")
  await page.getByLabel("Which stop?").selectOption({ index: 1 })
  for (const group of await page.getByRole("group").filter({ has: page.getByRole("radio") }).all()) await group.getByRole("radio", { name: "Yes" }).check()

  // As large and as hard to compress as a phone photo gets: 3000 x 2000 of noise.
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas")
    canvas.width = 3000
    canvas.height = 2000
    const context = canvas.getContext("2d")!
    const image = context.createImageData(3000, 2000)
    for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256)
    context.putImageData(image, 0, 0)
    return canvas.toDataURL("image/jpeg", 0.95).split(",")[1]
  })
  const buffer = Buffer.from(picture, "base64")
  expect(buffer.length).toBeGreaterThan(3_000_000)
  await page.getByLabel(/Photo of the stop/).setInputFiles({ name: "stop.jpg", mimeType: "image/jpeg", buffer })
  await expect(page.getByAltText("Your photo of the stop")).toBeVisible({ timeout: 20_000 })

  await page.reload()
  await expect(page.getByAltText("Your photo of the stop")).toBeVisible()
  await expect(page.getByRole("radio", { name: "Yes" }).first()).toBeChecked()

  const sent = page.waitForRequest((request) => request.url().endsWith("/api/field/surveys") && request.method() === "POST")
  await page.getByRole("button", { name: "Save this survey" }).click()
  const { photo } = (await sent).postDataJSON() as { photo: string }
  expect(photo.startsWith("data:image/jpeg;base64,/9j/")).toBe(true)
  expect(Buffer.from(photo.split(",")[1], "base64").length).toBeLessThanOrEqual(300 * 1024)
  await expect(page.getByText(/It is used once an admin approves it/)).toBeVisible()
})

test("the accessibility map works while the server cannot be reached", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort())
  await page.goto("/access-map")
  await expect(page.getByRole("heading", { level: 1, name: "Accessibility map of Bengaluru" })).toBeVisible()
  await expect(page.locator(".leaflet-marker-icon")).toHaveCount(221)
})

test("a sentence with wrongly heard names: asks only where it is unsure, then one tap finds the routes", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto("/plan")
  const sentence = page.getByRole("textbox", { name: "Your trip in one sentence" })
  await sentence.fill("take me to magestic from silk bored, my leg is broken")
  await sentence.press("Enter")
  // On a phone the answer must not open behind the page's own "Find Routes" bar.
  const silkBoard = page.getByRole("group", { name: "Which place did you mean?" }).getByRole("button", { name: "Silk Board", exact: true })
  await silkBoard.waitFor()
  expect(await silkBoard.evaluate((button) => {
    const { x, y, width, height } = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }), "the answer is hidden").toBe(true)
  expect(await page.evaluate(() => window.scrollY), "only the panel moves, not the page").toBe(0)
  await silkBoard.click()
  const heard = page.getByRole("group", { name: "I understood:" })
  await expect(heard).toContainText("From Silk Board")
  await expect(heard).toContainText("To Majestic")
  await expect(heard).toContainText("Travelling as: Reduced Mobility")
  await heard.getByRole("button", { name: "Find routes" }).click()
  await expect(page.getByRole("button", { name: "Start Journey" })).toBeVisible({ timeout: 40_000 })
  await expect(heard).toHaveCount(0)
})

test("a trip in one sentence, in Kannada, fills the form only when confirmed; then family follow it from a link", async ({ page, browser }) => {
  test.setTimeout(150_000)
  await page.goto("/plan")
  const sentence = page.getByRole("textbox", { name: "Your trip in one sentence" })
  await sentence.fill("ನಾಳೆ ಬೆಳಿಗ್ಗೆ 9 ಗಂಟೆಗೆ ಅಜ್ಜಿ ಜೊತೆ ಸಿಲ್ಕ್ ಬೋರ್ಡ್\u200cನಿಂದ ಮೆಜೆಸ್ಟಿಕ್\u200cಗೆ")
  await sentence.press("Enter")
  const heard = page.getByRole("group", { name: "I understood:" })
  await expect(heard).toContainText("From Silk Board Metro", { timeout: 20_000 })
  await expect(heard).toContainText("With: 1 Senior")
  await expect(page.locator("#trip-time")).toHaveCount(0)
  await heard.getByRole("button", { name: "Fill the form" }).click()
  await expect(page.locator("#trip-time")).toHaveValue("09:00")
  await expect(page.getByText(/Travelling together · 2 people/)).toBeVisible()
  // On a laptop this list sits in a narrow panel: each name still fits on one line beside its buttons.
  for (const name of ["Senior", "Baby in a stroller", "Wheelchair user", "Reduced mobility"]) {
    const box = await page.getByRole("group", { name: "Travelling with others?" }).getByText(name, { exact: true }).boundingBox()
    expect(box?.height, `"${name}" is squeezed onto several lines`).toBeLessThan(25)
  }
  await page.getByRole("button", { name: "Find Routes" }).click()
  await page.getByRole("button", { name: "Start Journey" }).click({ timeout: 40_000 })
  await page.getByRole("button", { name: /Simulate journey/ }).click()

  await page.getByRole("button", { name: "Share", exact: true }).click()
  await page.getByRole("button", { name: "Make a link" }).click()
  const link = await page.getByRole("textbox", { name: "Link for your family" }).inputValue({ timeout: 20_000 })
  await page.getByRole("button", { name: "Close" }).click()
  await expect(page.getByText("Sharing with family")).toBeVisible()

  const family = await (await browser.newContext()).newPage() // another phone, no account
  await family.goto(link)
  await expect(family.getByRole("heading", { level: 1 })).toHaveText("Journey to Majestic Metro")
  await expect(family.getByText(/Practice journey/)).toBeVisible()
  await expect(family.getByText(/Updated (just now|1 min ago)/)).toBeVisible({ timeout: 20_000 })
  await page.getByRole("button", { name: "Stop sharing" }).click()
  await expect(family.getByRole("heading", { level: 1 })).toHaveText("This link has ended", { timeout: 40_000 })
  await expect(family.getByText(/Majestic/)).toHaveCount(0)
  await family.context().close()
})

test("a standard rider sees four routes first, all of them on request, or one kind, with the keyboard", async ({ page }) => {
  await plan(page)
  const rows = page.getByRole("button", { name: /^Option \d+:/ })
  await expect(rows).toHaveCount(3) // and the chosen one above them
  const chosen = await page.getByRole("article").getAttribute("aria-label")
  const more = page.getByRole("button", { name: /^Show all \d+ routes$/ })
  const total = Number(/\d+/.exec(await more.innerText())![0])
  await more.focus()
  await page.keyboard.press("Enter")
  await expect(rows).toHaveCount(total - 1)
  await expect(page.getByRole("button", { name: /^Option 5:/ })).toBeFocused()

  const kinds = page.getByRole("group", { name: "Which routes to show" })
  for (const kind of ["Metro", "Bus", "Auto"]) {
    const button = kinds.getByRole("button", { name: new RegExp(`^${kind} \\d+$`) })
    const count = Number(/\d+/.exec(await button.innerText())![0])
    expect(count, `${kind} routes from Silk Board to Majestic`).toBeGreaterThan(0)
    await button.focus()
    await page.keyboard.press("Space")
    await expect(rows).toHaveCount(count)
    await expect(button).toHaveAttribute("aria-pressed", "true")
  }
  expect(await page.getByRole("article").getAttribute("aria-label")).toBe(chosen)
})

test("a senior is told that the evening train is too full, and plans for a quieter time with one tap", async ({ page }) => {
  await plan(page, "MG Road → Majestic", "18:30", "Senior")
  const tip = page.getByText(/^At your time the train is \d+% full\. Leave at \d+:\d\d PM and it is about \d+% full\.$/)
  await expect(tip).toBeVisible()
  await page.getByRole("button", { name: /^Plan for \d+:\d\d PM$/ }).click()
  await expect(tip).toBeHidden({ timeout: 40_000 })
  await expect(page.getByRole("region", { name: "Best for you" })).toContainText(/Train \d+% full \(BMRCL\)/)
})

test.describe("Fail-Safe Routes, as a guest", () => {
  test.setTimeout(150_000)

  test("every option gets a Plan B, and a late bus on the way offers it", async ({ page }) => {
    await plan(page)
    // The option that takes a bus becomes the answer, if it is not already.
    const hero = page.getByRole("article")
    if (!/Bus/.test(await hero.innerText())) await page.getByRole("button", { name: /^Option \d/ }).filter({ hasText: /Bus \S/ }).first().click()
    const panel = page.getByRole("region", { name: "If something goes wrong" })
    await expect(panel).toContainText(/Holds up in \d of \d problems?/, { timeout: 60_000 })
    await expect(panel).toContainText(/If bus \S+ hasn't come by \d+:\d\d (AM|PM)/)
    await expect(panel).toContainText("If heavy rain starts")

    await page.getByRole("button", { name: "Start Journey" }).click()
    await page.getByRole("button", { name: /Simulate journey/ }).click()
    await page.getByRole("button", { name: "Bus is late" }).click()
    await page.getByRole("button", { name: "60×" }).click()
    const late = page.getByTestId("late-bus")
    await expect(late).toContainText(/Bus \S+ is late/, { timeout: 60_000 })
    const use = late.getByRole("button", { name: "Use Plan B" })
    if (await use.isVisible()) {
      await use.click()
      await expect(late).toBeHidden()
      await expect(page.getByText(/Step 1 of \d/)).toBeVisible()
    } else await late.getByRole("button", { name: "OK, I'll wait" }).click()
  })

  test("when Plan B cannot be checked, planning and navigation are untouched", async ({ page }) => {
    await page.route("**/api/routes/fail-safe", (route) => route.abort())
    await plan(page)
    await expect(page.getByText(/Plan B could not be checked right now/)).toBeVisible({ timeout: 20_000 })
    await page.getByRole("button", { name: "Start Journey" }).click()
    await expect(page.getByRole("dialog", { name: "Live navigation" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Swap" })).toBeVisible()
  })
})
