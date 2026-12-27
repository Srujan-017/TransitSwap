import { mkdirSync } from "node:fs"
import { test, expect, type Locator, type Page } from "@playwright/test"

/** Records the exam demonstration, with a caption for each step (npm run demo:record). */
const VIDEO = "docs/demo/video/TransitSwap_Demo.webm"

/** A caption at the bottom of the screen, kept while the page changes. */
async function say(page: Page, text: string, seconds = 5) {
  await page.evaluate((words) => {
    document.getElementById("demo-caption")?.remove()
    const caption = document.createElement("div")
    caption.id = "demo-caption"
    caption.textContent = words
    caption.style.cssText = "position:fixed;left:0;right:0;margin:0 auto;width:fit-content;bottom:20px;z-index:2147483647;max-width:1000px;padding:12px 22px;border-radius:12px;background:#0b1f3a;color:#fff;font:600 20px/1.4 sans-serif;text-align:center;box-shadow:0 6px 24px #0006;pointer-events:none"
    document.body.append(caption)
  }, text)
  await page.waitForTimeout(seconds * 1000)
}

/** Brings part of the page to the middle of the screen, slowly enough to follow. */
async function show(target: Locator, seconds = 4) {
  await target.evaluate((element) => element.scrollIntoView({ behavior: "smooth", block: "center" }))
  await target.page().waitForTimeout(seconds * 1000)
}

test("the exam demonstration", async ({ page }) => {
  await page.goto("/")
  await say(page, "TransitSwap: Bengaluru journeys for the person who is travelling. No sign-in needed.")

  // 1. One sentence, in Kannada
  await page.goto("/plan")
  await say(page, "Say or type the trip in one sentence, in Kannada or English.", 3)
  const sentence = page.getByRole("textbox", { name: "Your trip in one sentence" })
  await sentence.pressSequentially("ಅಜ್ಜಿ ಜೊತೆ ಸಿಲ್ಕ್ ಬೋರ್ಡ್\u200cನಿಂದ ಮೆಜೆಸ್ಟಿಕ್\u200cಗೆ ಹೋಗಬೇಕು", { delay: 60 })
  await sentence.press("Enter")
  const heard = page.getByRole("group", { name: "I understood:" })
  await expect(heard).toBeVisible({ timeout: 20_000 })
  await say(page, "It says what it understood: from Silk Board to Majestic, with grandmother.")
  await heard.getByRole("button", { name: "Fill the form" }).click()
  await page.getByRole("button", { name: "Find Routes" }).click()
  await expect(page.getByRole("button", { name: "Start Journey" })).toBeVisible({ timeout: 40_000 })
  await say(page, "One clear answer for the two of them, with the rules it was planned by.")
  const why = page.getByText("Why this route?", { exact: true }).first()
  if (await why.isVisible()) await show(why)

  // 2. A Plan B before leaving
  await page.goto("/demo-lab")
  const failSafe = page.getByRole("region", { name: /^10\. Fail-Safe Routes/ })
  await show(failSafe, 1)
  await say(page, "Fail-Safe Routes: a Plan B for each thing that can go wrong, checked before you leave.", 3)
  await failSafe.getByRole("button").first().click()
  await expect(failSafe).toContainText(/Holds up in \d of \d problems?/, { timeout: 60_000 })
  await show(failSafe, 1)
  await say(page, "If the bus has not come by this time, what to do, and when you arrive.", 8)

  // 3. Heavy rain
  const monsoon = page.getByRole("region", { name: /^9\. Monsoon mode/ })
  await show(monsoon, 1)
  await say(page, "Heavy rain at Silk Board: the bus passes flood-prone places from BBMP's own list.", 3)
  await monsoon.getByRole("button").first().click()
  await expect(monsoon.getByRole("status")).toHaveCount(0, { timeout: 60_000 })
  await page.waitForTimeout(1500)
  await show(monsoon, 1)
  await say(page, "In rain the dry metro route goes first. The bus stays listed, with its warning.", 6)

  // 4. The accessibility map
  await page.goto("/access-map")
  await expect(page.locator(".leaflet-marker-icon").first()).toBeVisible()
  await say(page, "221 areas of the city: can a wheelchair user reach Majestic by metro, and at what cost?", 6)
  await show(page.getByRole("list", { name: /lift/i }).first(), 1)
  await say(page, "Which lift would hurt the most people if it failed? A list the metro could use.", 6)

  // 5. The evidence (this page needs a sign-in; the demo account is printed on the sign-in page)
  await page.goto("/login")
  await page.getByRole("button", { name: "Fill in the demo account" }).click()
  await say(page, "Signing in is only needed to save journeys, and for the research page.", 3)
  await page.getByRole("button", { name: "Sign In", exact: true }).last().click()
  await expect(page).toHaveURL(/\/dashboard/)
  await page.goto("/research")
  await show(page.getByRole("heading", { name: /When something goes wrong/ }), 1)
  await say(page, "Every number is measured by a script in the project, and says what is simulated.", 6)
  await show(page.getByRole("heading", { name: /learn a rider/ }), 1)
  await say(page, "TransitDNA starts from the rules, and is used only when it predicts the rider better.", 6)

  mkdirSync("docs/demo/video", { recursive: true })
  const video = page.video()!
  await page.close()
  await video.saveAs(VIDEO)
})
