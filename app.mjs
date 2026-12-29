const $ = (selector) => document.querySelector(selector);
const library = $("#library");
const reader = $("#reader");
const grid = $("#book-grid");
const lines = $("#reading-lines");
const wordsPerLine = 7;
const slider = document.createElement("input");
slider.type = "range";
slider.min = "0";
slider.max = "100";
slider.step = "1";
slider.value = "0";
slider.className = "word-slider";
slider.setAttribute("aria-describedby", "reader-instructions");

let books = [];
let currentBook = null;
let words = [];
let wordElements = [];
let lineElements = [];
let lineStarts = [];
let currentWord = 0;
let currentLine = 0;
let completedWords = 0;
let activePointer = null;

const wordCount = (content) => content.trim().split(/\s+/u).length;
const wordLabel = (count) => ({ one: "słowo", few: "słowa", many: "słów" })[new Intl.PluralRules("pl").select(count)];

async function loadLibrary() {
  $("#retry").hidden = true;
  $("#library-status").hidden = false;
  $("#library-status").textContent = "Otwieramy biblioteczkę…";
  try {
    const response = await fetch(new URL("books.json", import.meta.url));
    if (!response.ok) throw new Error("Could not load books");
    const data = await response.json();
    if (!Array.isArray(data) || data.some((book) => !book || typeof book.title !== "string" || !book.title.trim() || typeof book.content !== "string" || !book.content.trim())) {
      throw new Error("Expected books with a title and content");
    }
    await document.fonts.ready;
    books = data;
    grid.replaceChildren();
    books.forEach((book, index) => {
      const card = $("#book-template").content.firstElementChild.cloneNode(true);
      const count = wordCount(book.content);
      card.querySelector(".book-number").textContent = String(index + 1).padStart(2, "0");
      card.querySelector(".book-meta").textContent = `${count} ${wordLabel(count)} · Krótka czytanka`;
      card.querySelector(".book-card-title").textContent = book.title;
      card.querySelector(".book-preview").textContent = book.content;
      card.addEventListener("click", () => openBook(index));
      grid.append(card);
    });
    $("#book-count").textContent = String(books.length).padStart(2, "0");
    $("#library-status").textContent = books.length ? "" : "Biblioteczka czeka na pierwszą czytankę.";
    $("#library-status").hidden = books.length > 0;
  } catch {
    $("#library-status").textContent = "Nie udało się otworzyć biblioteczki. Spróbuj ponownie.";
    $("#retry").hidden = false;
  }
}

function openBook(index) {
  currentBook = index;
  words = books[index].content.trim().split(/\s+/u);
  currentWord = 0;
  currentLine = 0;
  completedWords = 0;
  activePointer = null;
  lineElements = [];
  lineStarts = [];
  lines.replaceChildren();
  wordElements = words.map((word) => {
    const element = document.createElement("span");
    element.className = "reading-word";
    const text = document.createElement("span");
    text.className = "word-text";
    text.textContent = word;
    const slot = document.createElement("span");
    slot.className = "slider-slot";
    element.append(text, slot);
    return element;
  });
  $("#book-title").textContent = books[index].title;
  $("#reading-progress").max = words.length;
  $("#finished").hidden = true;
  $("#reader-status").textContent = "";
  library.hidden = true;
  reader.hidden = false;
  document.body.classList.add("is-reading");
  document.title = `${books[index].title} · Czytam`;
  window.scrollTo(0, 0);
  layoutLines(true);
}

function updateSlider() {
  const value = Number(slider.value);
  slider.style.setProperty("--progress", `${value}%`);
  slider.setAttribute("aria-valuetext", `${value}%`);
  wordElements[currentWord]?.style.setProperty("--word-progress", `${value}%`);
}

function updateProgress() {
  $("#reading-progress").value = completedWords;
  $("#progress-count").textContent = `${completedWords} / ${words.length}`;
}

function lineEnd() {
  return lineStarts[currentLine + 1] ?? words.length;
}

function updateReadingWindow() {
  lineElements.forEach((line, index) => {
    line.classList.toggle("is-focused", index === currentLine);
    line.inert = index < currentLine || index > currentLine + 2;
  });
  const offset = lineElements[currentLine].getBoundingClientRect().top - lines.getBoundingClientRect().top;
  lines.style.setProperty("--line-offset", `${offset}px`);
}

function layoutLines(focus = document.activeElement === slider) {
  const anchor = currentWord >= lineEnd() ? currentWord - 1 : currentWord;
  resetDrag();
  slider.remove();
  lines.classList.remove("is-moving");
  lines.classList.add("is-measuring");
  lines.replaceChildren(...wordElements);
  const availableWidth = lines.clientWidth;
  const gap = parseFloat(getComputedStyle(lines).columnGap);
  const widths = wordElements.map((word) => word.getBoundingClientRect().width);
  lineElements = [];
  lineStarts = [];
  let usedWidth = 0;
  let count = 0;
  wordElements.forEach((word, index) => {
    if (!count || count === wordsPerLine || usedWidth + gap + widths[index] > availableWidth) {
      const line = document.createElement("div");
      line.className = "reading-line";
      lineElements.push(line);
      lineStarts.push(index);
      usedWidth = 0;
      count = 0;
    }
    lineElements.at(-1).append(word);
    usedWidth += (count ? gap : 0) + widths[index];
    count += 1;
  });
  lines.replaceChildren(...lineElements);
  lines.classList.remove("is-measuring");
  currentLine = lineStarts.findLastIndex((start) => start <= anchor);
  updateReadingWindow();
  updateLineNavigation();
  updateProgress();
  if (currentWord < lineEnd()) {
    $("#reader-status").textContent = "";
    activateWord(focus);
  }
}

function updateLineNavigation() {
  $("#line-count").textContent = `Wiersz ${currentLine + 1} / ${lineElements.length}`;
  $("#previous-line").disabled = currentLine === 0;
  $("#next-line").disabled = currentLine === lineElements.length - 1 || completedWords < lineEnd();
  $("#reader-hint").textContent = currentWord >= lineEnd() && currentLine < lineElements.length - 1
    ? "Wiersz przeczytany. Przejdź strzałką w dół."
    : "Przesuwaj kółko w prawo. Czytaj po jednym słowie.";
}

function focusLine(index) {
  resetDrag();
  wordElements[currentWord]?.classList.remove("is-current");
  wordElements[currentWord]?.removeAttribute("aria-current");
  currentLine = index;
  currentWord = lineStarts[index];
  lines.classList.add("is-moving");
  updateReadingWindow();
  $("#finished").hidden = true;
  $("#reader-status").textContent = "";
  updateLineNavigation();
  activateWord();
}

function activateWord(focus = true) {
  const element = wordElements[currentWord];
  element.classList.add("is-current");
  element.setAttribute("aria-current", "true");
  element.querySelector(".slider-slot").append(slider);
  slider.value = "0";
  updateSlider();
  updateProgress();
  updateSliderLabel();
  if (focus) slider.focus({ preventScroll: true });
}

function updateSliderLabel() {
  if (currentWord >= words.length) return;
  const word = reader.dataset.uppercase === "true" ? words[currentWord].toLocaleUpperCase("pl") : words[currentWord];
  slider.setAttribute("aria-label", `Przeczytaj słowo ${currentWord + 1} z ${words.length}: ${word}`);
}

function advanceWord() {
  if (currentBook === null || currentWord >= lineEnd()) return;
  const element = wordElements[currentWord];
  element.classList.remove("is-current");
  element.classList.add("is-read");
  element.removeAttribute("aria-current");
  currentWord += 1;
  completedWords = Math.max(completedWords, currentWord);
  if (currentWord < lineEnd()) {
    activateWord();
  } else {
    slider.remove();
    updateProgress();
    updateLineNavigation();
    if (currentWord === words.length) {
      $("#finished").hidden = false;
      $("#reader-status").textContent = "Cała czytanka przeczytana!";
      $("#finished-title").focus({ preventScroll: true });
    } else {
      $("#reader-status").textContent = "Wiersz przeczytany. Przejdź strzałką w dół.";
      $("#next-line").focus({ preventScroll: true });
    }
  }
}

function resetDrag() {
  activePointer = null;
  slider.value = "0";
  updateSlider();
}

slider.addEventListener("pointerdown", (event) => {
  const rect = slider.getBoundingClientRect();
  const thumb = 42;
  const center = rect.left + thumb / 2 + (rect.width - thumb) * Number(slider.value) / 100;
  if (!event.isPrimary || event.button !== 0 || Math.abs(event.clientX - center) > thumb / 2 + 5) {
    event.preventDefault();
    return;
  }
  activePointer = event.pointerId;
});

slider.addEventListener("input", () => {
  updateSlider();
  if (Number(slider.value) === 100 && activePointer === null) advanceWord();
});

window.addEventListener("pointerup", (event) => {
  if (event.pointerId !== activePointer) return;
  activePointer = null;
  if (Number(slider.value) === 100) advanceWord();
});

window.addEventListener("pointercancel", (event) => {
  if (event.pointerId === activePointer) resetDrag();
});
window.addEventListener("blur", resetDrag);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) resetDrag();
});

function showLibrary() {
  const previousBook = currentBook;
  resetDrag();
  currentBook = null;
  reader.hidden = true;
  library.hidden = false;
  document.body.classList.remove("is-reading");
  slider.remove();
  lines.replaceChildren();
  words = [];
  wordElements = [];
  lineElements = [];
  lineStarts = [];
  currentWord = 0;
  currentLine = 0;
  completedWords = 0;
  document.title = "Czytam · Biblioteka";
  grid.children[previousBook]?.focus();
}

$("#back").addEventListener("click", showLibrary);
$(".brand").addEventListener("click", (event) => {
  event.preventDefault();
  if (currentBook !== null) showLibrary();
  else window.scrollTo({ top: 0, behavior: "instant" });
});
$("#restart").addEventListener("click", () => openBook(currentBook));
$("#read-again").addEventListener("click", () => openBook(currentBook));
$("#retry").addEventListener("click", loadLibrary);
$("#previous-line").addEventListener("click", () => {
  if (currentLine > 0) focusLine(currentLine - 1);
});
$("#next-line").addEventListener("click", () => {
  if (currentLine < lineElements.length - 1 && completedWords >= lineEnd()) focusLine(currentLine + 1);
});

for (const [id, uppercase] of [["uppercase", true], ["mixed-case", false]]) {
  $(`#${id}`).addEventListener("click", () => {
    resetDrag();
    reader.dataset.uppercase = String(uppercase);
    $("#uppercase").setAttribute("aria-pressed", String(uppercase));
    $("#mixed-case").setAttribute("aria-pressed", String(!uppercase));
    layoutLines(false);
  });
}

window.addEventListener("resize", () => {
  if (currentBook !== null) layoutLines();
});

loadLibrary();
