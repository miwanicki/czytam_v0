# Czytam

A static Polish reading library for a large tablet or desktop. Drag the circle under the current word to the right, then release to move to the next word. Partial drags stay on the same word; tapping the far end does not advance it. The native range also supports the keyboard (arrow keys or End). Uppercase is the default, with an optional mixed case view.

The reader has a fixed three-line window: the active line stays at the top, with up to two upcoming lines at 8% opacity. All earlier and later lines are clipped. Press ↓ after completing a line to shift the text upward, or ↑ to shift it back and reread the previous line. Switching lines starts the selected line at its first word. Previously read words retain their credit, so rereading does not inflate or erase progress. Motion respects the reduced-motion setting.

Serve the repository root, then open `http://localhost:8000/czytam/`:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

The library loads the adjacent `books.json`, an array of objects with `title` and `content` strings. Add an entry to add another tile. Content is plain text; whitespace separates words, and punctuation stays attached. Text uses a larger font sized for the screen, independent of story length. Words are packed into single lines with at most seven words each; changing orientation or letter case reflows the lines while retaining the current word and reading progress. Progress is kept only while the reader is open; reopening or restarting begins with the first word.

The original sample uses only A, E, I, O, U, Y and M, P, T, L, so it stays within a conservative subset of the early sounds in Jagoda Cieszyńska’s *Kocham czytać*. It uses simple open syllables and avoids consonant clusters, digraphs and nasal vowels. It is supplementary practice, rather than a reproduction of the booklets or a complete implementation of the method.

The app uses system fonts already installed on the device and needs no build step, font downloads or external service. The `czytam/` directory contains every runtime asset. To host it separately, copy its contents into your site root; no other repository folders are required.

Browser checks cover mouse and touch dragging, cancellation, keyboard reading, the fixed window, line completion and arrow navigation, faded context, long stories, reflow, rereading, restart, completion, library navigation, tablet layout and loading errors:

```sh
cd czytam
npm ci
npx playwright install chromium
npm test
```

Screenshots are written to the ignored `test-results/` directory. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use an existing Chromium installation.
