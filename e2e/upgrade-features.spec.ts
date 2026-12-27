import { test, expect } from "@playwright/test"

/** The upgrade plan's features in a real browser, against the real servers (see playwright.config.ts). */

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
