import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const results = new URL("../test-results/", import.meta.url);
const books = JSON.parse(await readFile(new URL("czytam/books.json", root), "utf8"));
const words = books[0].content.trim().split(/\s+/u);
assert.match(books[0].content.toLocaleUpperCase("pl"), /^[AEIOUYMLPT\s.,!?]+$/u);
const types = { html: "text/html", mjs: "text/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", ttf: "font/ttf" };
const server = createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  const file = new URL(`.${path.endsWith("/") ? `${path}index.html` : path}`, root);
  if (!file.href.startsWith(root.href)) { response.writeHead(403); response.end(); return; }
  try {
    const content = await readFile(file);
    response.writeHead(200, { "Content-Type": types[file.pathname.split(".").at(-1)] || "application/octet-stream" });
    response.end(content);
  } catch {
    response.writeHead(404); response.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const errors = [];

async function open(page) {
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${address}/czytam/`);
  await page.locator(".book-card").waitFor();
  await page.evaluate(() => document.fonts.ready);
}

async function expectProgress(page, count, hasSlider) {
  const progress = await page.locator("#reading-progress").evaluate((progress) => ({ value: progress.value, max: progress.max }));
  hasSlider ??= count < progress.max;
  assert.equal(progress.value, count);
  assert.equal(await page.locator(".is-read").count(), count);
  assert.equal(await page.locator(".is-current").count(), hasSlider ? 1 : 0);
  assert.equal(await page.locator(".word-slider").count(), hasSlider ? 1 : 0);
}

async function expectFocusedLine(page, index) {
  assert.equal(await page.locator(".reading-line.is-focused").count(), 1);
  await page.waitForFunction((index) => [...document.querySelectorAll(".reading-line")].every((line, lineIndex) => {
    const opacity = Number(getComputedStyle(line).opacity);
    const top = document.querySelector(".reading-window").getBoundingClientRect().top;
    return lineIndex === index ? opacity === 1 && Math.abs(line.getBoundingClientRect().top - top) < .5 : opacity <= .1;
  }), index);
  const opacity = await page.locator(".reading-line").evaluateAll((lines) => lines.map((line) => Number(getComputedStyle(line).opacity)));
  assert.equal(opacity[index], 1);
  assert(opacity.every((value, lineIndex) => lineIndex === index || value <= .1));
  assert.equal(await page.locator("#previous-line").isDisabled(), index === 0);
  assert.match(await page.locator("#line-count").textContent(), new RegExp(`Wiersz ${index + 1} /`));
  const windowState = await page.evaluate(() => {
    const windowRect = document.querySelector(".reading-window").getBoundingClientRect();
    const rows = [...document.querySelectorAll(".reading-line")];
    return {
      visible: rows.flatMap((line, index) => {
        const rect = line.getBoundingClientRect();
        return rect.bottom > windowRect.top + .5 && rect.top < windowRect.bottom - .5 ? [index] : [];
      }),
      inert: rows.map((line) => line.inert),
      total: rows.length,
      height: windowRect.height,
      rowHeight: rows[0].getBoundingClientRect().height,
    };
  });
  const visible = Array.from({ length: Math.min(3, windowState.total - index) }, (_, offset) => index + offset);
  assert.deepEqual(windowState.visible, visible, "Only the current line and up to two following lines appear inside the clipped window");
  assert(windowState.inert.every((inert, row) => inert === !visible.includes(row)));
  assert(Math.abs(windowState.height - windowState.rowHeight * 3) < 1, "The window keeps three line slots even at the end of the story");
}

async function finishLine(page) {
  for (let index = 0; index < 7 && await page.locator(".word-slider").count(); index += 1) {
    await page.locator(".word-slider").press("End");
  }
  assert.equal(await page.locator(".word-slider").count(), 0, "Reading stops at the end of the focused line");
}

async function finishBook(page) {
  const count = await page.locator(".reading-line").count();
  const start = await page.locator(".is-focused").evaluate((line) => [...line.parentNode.children].indexOf(line));
  for (let index = start; index < count; index += 1) {
    await finishLine(page);
    if (index < count - 1) await page.locator("#next-line").press("Enter");
  }
}

async function mouseDrag(page, fraction = 1) {
  const range = page.locator(".word-slider");
  await range.scrollIntoViewIfNeeded();
  const box = await range.boundingBox();
  const value = Number(await range.inputValue()) / 100;
  const start = box.x + 21 + (box.width - 42) * value;
  const end = box.x + 21 + (box.width - 42) * fraction;
  await page.mouse.move(start, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(end, box.y + box.height / 2, { steps: 8 });
}

async function expectLayout(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const rows = await page.locator(".reading-line").evaluateAll((lines) => lines.map((line) => [...line.children].map((word) => word.getBoundingClientRect().top)));
  assert(rows.every((row) => row.length <= 7));
  assert(rows.every((row) => row.every((top) => top === row[0])), "Words fit on a single visual line");
  assert.equal(await page.locator(".reading-word").evaluateAll((words) => {
    const window = document.querySelector(".reading-window").getBoundingClientRect();
    return words.every((word) => word.getBoundingClientRect().right <= window.right + .5);
  }), true, "Words fit within the window without shrinking the story font");
  const slider = await page.locator(".word-slider").boundingBox();
  const word = await page.locator(".is-current .word-text").boundingBox();
  assert(slider.y >= word.y + word.height);
  assert(Math.abs(slider.x + slider.width / 2 - word.x - word.width / 2) < 1);
}

try {
  await mkdir(results, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 1024 }, reducedMotion: "reduce" });
  await page.goto(address);
  await page.locator('#section-other + nav a[href="czytam/"]').click();
  await page.locator(".book-card").waitFor();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator(".book-card").count(), 1);
  assert.equal(await page.locator(".book-card-title").textContent(), books[0].title);
  await page.screenshot({ path: new URL("library-desktop.png", results).pathname, fullPage: true });
  await page.locator(".book-card").click();
  await expectLayout(page);
  await expectProgress(page, 0);
  await expectFocusedLine(page, 0);
  const initialWindow = await page.locator(".reading-window").boundingBox();
  const initialFont = await page.locator(".word-text").first().evaluate((word) => getComputedStyle(word).fontSize);
  assert(parseFloat(initialFont) >= 52);
  const initialPageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  assert.equal(await page.locator("#next-line").isDisabled(), true);
  assert.equal(await page.locator("#reader").getAttribute("data-uppercase"), "true");
  const positions = await page.locator(".reading-word").evaluateAll((elements) => elements.map((word) => ({ left: word.offsetLeft, top: word.offsetTop, width: word.offsetWidth })));
  const firstRange = await page.locator(".word-slider").boundingBox();
  await page.mouse.click(firstRange.x + firstRange.width - 2, firstRange.y + firstRange.height / 2);
  await expectProgress(page, 0);
  await mouseDrag(page, .5);
  await page.mouse.up();
  await expectProgress(page, 0);
  assert(Number(await page.locator(".word-slider").inputValue()) > 0);
  await mouseDrag(page);
  await expectProgress(page, 0);
  await page.mouse.move(firstRange.x + firstRange.width + 80, firstRange.y + firstRange.height / 2);
  await expectProgress(page, 0);
  await page.mouse.up();
  await expectProgress(page, 1);
  assert.equal(await page.locator(".word-slider").inputValue(), "0");
  assert.deepEqual(await page.locator(".reading-word").evaluateAll((elements) => elements.map((word) => ({ left: word.offsetLeft, top: word.offsetTop, width: word.offsetWidth }))), positions, "Moving the slider does not move words");
  await page.locator("#mixed-case").click();
  await expectProgress(page, 1);
  assert.equal(await page.locator(".is-current .word-text").evaluate((word) => getComputedStyle(word).textTransform), "none");
  await page.locator("#uppercase").click();
  await page.locator(".word-slider").focus();
  await page.keyboard.press("ArrowRight");
  await expectProgress(page, 1);
  await page.keyboard.press("End");
  await expectProgress(page, 2);
  const firstLineLength = await page.locator(".reading-line").first().locator(".reading-word").count();
  await finishLine(page);
  await expectProgress(page, firstLineLength, false);
  await expectFocusedLine(page, 0);
  assert.equal(await page.locator("#next-line").isDisabled(), false);
  assert.equal(await page.locator("#next-line").evaluate((button) => document.activeElement === button), true);
  assert.match(await page.locator("#reader-hint").textContent(), /Wiersz przeczytany/);
  await page.keyboard.press("End");
  await expectProgress(page, firstLineLength, false);
  await page.keyboard.press("Enter");
  await expectProgress(page, firstLineLength);
  await expectFocusedLine(page, 1);
  assert.deepEqual(await page.locator(".reading-window").boundingBox(), initialWindow, "The reading window stays in the same screen position after ↓");
  assert.equal(await page.locator("#next-line").isDisabled(), true);
  await mouseDrag(page, .5);
  await page.mouse.up();
  await page.locator("#previous-line").click();
  await expectFocusedLine(page, 0);
  await expectProgress(page, firstLineLength);
  assert.deepEqual(await page.locator(".reading-window").boundingBox(), initialWindow, "The reading window stays in the same screen position after ↑");
  assert.equal(await page.locator(".word-slider").inputValue(), "0");
  assert.equal(await page.locator(".is-current .word-text").textContent(), words[0]);
  assert.equal(await page.locator(".is-current .word-text").evaluate((word) => getComputedStyle(word).color), "rgba(0, 0, 0, 0)", "The slider colour highlight also works when rereading");
  await page.keyboard.press("End");
  await expectProgress(page, firstLineLength);
  await page.locator("#next-line").click();
  await expectFocusedLine(page, 1);
  assert.equal(await page.locator(".is-current .word-text").textContent(), words[firstLineLength]);
  assert.equal(await page.locator(".word-slider").inputValue(), "0");
  await page.screenshot({ path: new URL("reader-desktop.png", results).pathname, fullPage: true });
  await page.locator("#restart").click();
  await expectProgress(page, 0);
  await expectFocusedLine(page, 0);
  await finishBook(page);
  await expectProgress(page, words.length);
  assert.equal(await page.locator("#finished").isVisible(), true);
  assert.equal(await page.locator("#finished-title").evaluate((heading) => document.activeElement === heading), true);
  assert.equal(await page.locator("#next-line").isDisabled(), true);
  const lastLine = await page.locator(".reading-line").count() - 1;
  await expectFocusedLine(page, lastLine);
  assert.deepEqual(await page.locator(".reading-window").boundingBox(), initialWindow, "The window does not collapse or scroll when the story ends");
  await page.locator("#previous-line").click();
  await expectFocusedLine(page, lastLine - 1);
  await expectProgress(page, words.length, true);
  assert.equal(await page.locator("#finished").isVisible(), false);
  await page.locator("#next-line").click();
  await finishLine(page);
  await expectProgress(page, words.length);
  assert.equal(await page.locator("#finished").isVisible(), true);
  await page.locator("#read-again").click();
  await expectProgress(page, 0);
  await expectFocusedLine(page, 0);
  await mouseDrag(page, .5);
  await page.mouse.up();
  await page.locator("#back").click();
  assert.equal(await page.locator("#library").isVisible(), true);
  assert.equal(await page.locator(".word-slider").count(), 0);
  assert.equal(await page.locator(".book-card").evaluate((card) => document.activeElement === card), true);
  await page.locator(".book-card").click();
  await expectProgress(page, 0);
  await expectFocusedLine(page, 0);
  await page.locator(".brand").click();
  assert.equal(await page.locator("#library").isVisible(), true);

  const touchContext = await browser.newContext({ viewport: { width: 1024, height: 1366 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
  const tablet = await touchContext.newPage();
  await open(tablet);
  await tablet.screenshot({ path: new URL("library-tablet.png", results).pathname, fullPage: true });
  await tablet.locator(".book-card").tap();
  await expectLayout(tablet);
  const tabletFirstLineLength = await tablet.locator(".reading-line").first().locator(".reading-word").count();
  const tabletWindow = await tablet.locator(".reading-window").boundingBox();
  const client = await touchContext.newCDPSession(tablet);
  async function touchDrag(cancel = false) {
    const box = await tablet.locator(".word-slider").boundingBox();
    const y = box.y + box.height / 2;
    const start = box.x + 21;
    const end = box.x + box.width - 21;
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: start, y }] });
    for (let step = 1; step <= 6; step += 1) {
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: start + (end - start) * step / 6, y }] });
    }
    return client.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
  }
  await touchDrag(true);
  await expectProgress(tablet, 0);
  assert.equal(await tablet.locator(".word-slider").inputValue(), "0");
  await touchDrag();
  await expectProgress(tablet, 1);
  await touchDrag();
  await expectProgress(tablet, 2);
  for (let index = 2; index < tabletFirstLineLength; index += 1) await touchDrag();
  await expectProgress(tablet, tabletFirstLineLength, false);
  await expectFocusedLine(tablet, 0);
  await tablet.locator("#next-line").tap();
  await expectFocusedLine(tablet, 1);
  assert.deepEqual(await tablet.locator(".reading-window").boundingBox(), tabletWindow);
  await touchDrag();
  await expectProgress(tablet, tabletFirstLineLength + 1);
  await tablet.screenshot({ path: new URL("reader-tablet.png", results).pathname, fullPage: true });
  const currentWordIndex = await tablet.locator(".is-current").evaluate((word) => [...document.querySelectorAll(".reading-word")].indexOf(word));
  await tablet.setViewportSize({ width: 1366, height: 834 });
  await tablet.waitForFunction((index) => {
    const word = document.querySelectorAll(".reading-word")[index];
    return getComputedStyle(word.querySelector(".word-text")).fontSize !== "52px" && word.classList.contains("is-current");
  }, currentWordIndex);
  await expectLayout(tablet);
  await expectProgress(tablet, tabletFirstLineLength + 1);
  assert.equal(await tablet.locator(".is-current").evaluate((word) => [...document.querySelectorAll(".reading-word")].indexOf(word)), currentWordIndex, "Orientation changes preserve the current word");
  const landscapeWindow = await tablet.locator(".reading-window").boundingBox();
  for (let index = 0; index < 2; index += 1) {
    await finishLine(tablet);
    await tablet.locator("#next-line").tap();
    assert.deepEqual(await tablet.locator(".reading-window").boundingBox(), landscapeWindow);
  }
  const focusedIndex = await tablet.locator(".is-focused").evaluate((line) => [...line.parentNode.children].indexOf(line));
  await expectFocusedLine(tablet, focusedIndex);
  assert(landscapeWindow.y >= 0 && landscapeWindow.y + landscapeWindow.height <= 834, "All three line slots fit on the landscape tablet");
  assert.equal(await tablet.locator(".line-navigation").evaluate((navigation) => {
    const rect = navigation.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  }), true, "Line controls remain visible while reading");
  await tablet.screenshot({ path: new URL("reader-landscape.png", results).pathname, fullPage: true });
  await touchContext.close();

  const longPage = await browser.newPage({ viewport: { width: 1366, height: 1024 }, reducedMotion: "reduce" });
  await longPage.route("**/books.json", (route) => route.fulfill({ json: [{ title: "Dłuższa czytanka", content: Array(12).fill(books[0].content).join(" ") }] }));
  await open(longPage);
  await longPage.locator(".book-card").click();
  assert(await longPage.locator(".reading-line").count() > 30);
  assert.equal(await longPage.locator(".word-text").first().evaluate((word) => getComputedStyle(word).fontSize), initialFont, "Story length does not change the reading font size");
  assert.deepEqual(await longPage.locator(".reading-window").boundingBox(), initialWindow);
  assert.equal(await longPage.evaluate(() => document.documentElement.scrollHeight), initialPageHeight, "Hidden lines do not make the page longer");
  for (let index = 0; index < 8; index += 1) {
    await expectFocusedLine(longPage, index);
    await finishLine(longPage);
    await longPage.locator("#next-line").click();
    assert.deepEqual(await longPage.locator(".reading-window").boundingBox(), initialWindow);
  }
  await expectFocusedLine(longPage, 8);
  await longPage.locator("#previous-line").click();
  await expectFocusedLine(longPage, 7);
  const beforeCase = await longPage.locator(".is-current").evaluate((word) => [...document.querySelectorAll(".reading-word")].indexOf(word));
  await longPage.locator("#mixed-case").click();
  assert.equal(await longPage.locator(".is-current").evaluate((word) => [...document.querySelectorAll(".reading-word")].indexOf(word)), beforeCase);
  await expectLayout(longPage);
  const mixedIndex = await longPage.locator(".is-focused").evaluate((line) => [...line.parentNode.children].indexOf(line));
  await expectFocusedLine(longPage, mixedIndex);
  assert.deepEqual(await longPage.locator(".reading-window").boundingBox(), initialWindow);
  await longPage.screenshot({ path: new URL("reader-long-story.png", results).pathname, fullPage: true });
  await finishBook(longPage);
  await expectFocusedLine(longPage, await longPage.locator(".reading-line").count() - 1);
  await expectProgress(longPage, words.length * 12);
  assert.deepEqual(await longPage.locator(".reading-window").boundingBox(), initialWindow, "Even the final line of a long story stays at the same screen position");

  const failure = await browser.newPage();
  await failure.route("**/books.json", (route) => route.fulfill({ status: 503, body: "unavailable" }));
  await failure.goto(`${address}/czytam/`);
  await failure.locator("#retry").waitFor();
  assert.match(await failure.locator("#library-status").textContent(), /Nie udało/);
  await failure.unroute("**/books.json");
  await failure.locator("#retry").click();
  await failure.locator(".book-card").waitFor();
  for (const data of [null, [{ title: "Pusta", content: "  " }], [{ title: "", content: "Mama" }]]) {
    await failure.route("**/books.json", (route) => route.fulfill({ json: data }));
    await failure.reload();
    await failure.locator("#retry").waitFor();
    await failure.unroute("**/books.json");
  }
  await failure.route("**/books.json", (route) => route.fulfill({ json: [] }));
  await failure.reload();
  await failure.waitForFunction(() => document.querySelector("#library-status").textContent.includes("czeka"));
  assert.equal(await failure.locator("#retry").isVisible(), false);
  await failure.unroute("**/books.json");
  await failure.route("**/books.json", (route) => route.fulfill({ json: [
    { title: "Pierwsza", content: "Mama ma mapy." },
    { title: "Druga", content: "Tata ma auto. Mama ma mapy, a Ala." },
  ] }));
  await failure.reload();
  await failure.locator(".book-card").first().click();
  assert.equal(await failure.locator("#previous-line").isDisabled(), true);
  assert.equal(await failure.locator("#next-line").isDisabled(), true);
  for (let index = 0; index < 3; index += 1) await failure.keyboard.press("End");
  assert.equal(await failure.locator("#finished").isVisible(), true);
  await failure.locator("#back").click();
  await failure.locator(".book-card").nth(1).click();
  assert.equal(await failure.locator("#book-title").textContent(), "Druga");
  assert.equal(await failure.locator(".reading-word").count(), 8);
  assert.equal(await failure.locator(".is-current .word-text").textContent(), "Tata");
  await finishLine(failure);
  assert.equal(await failure.locator("#finished").isVisible(), false);
  assert.equal(await failure.locator(".word-slider").count(), 0);
  await failure.locator("#next-line").click();
  await expectFocusedLine(failure, 1);
  assert.equal(await failure.locator("#next-line").isDisabled(), true);
  await finishLine(failure);
  assert.equal(await failure.locator("#finished").isVisible(), true);
  assert.deepEqual(errors, []);
  console.log("Passed: mouse, touch, cancellation, keyboard, fixed three-line window, arrow navigation, rereading, larger type, long stories, reflow, completion, restart, library and loading checks.");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
