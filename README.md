# StudyFlow

<img src="assets/icon.png" width="72" align="right" alt="StudyFlow logo">

A Windows desktop study planner for students who juggle school with self-study.
StudyFlow builds each day's schedule around fixed school hours, fits courses and
revision into the evening, keeps one day a week for recovery, and reminds you
when every session starts, even while the window is closed to the tray.

## Materials → plan → calendar → practice

1. **Lập kế hoạch**: pick a subject, its exam date and its files (PDF, DOCX, PPTX).
2. StudyFlow extracts the study units offline (PDF bookmarks, 第N課 lessons, "Contents" lists,
   headings, slide groups), or, with your own Anthropic API key, Claude reads the files and splits them.
3. The planner spreads the units over the subject's real sessions: learn → spaced recall →
   second pass → mock exam → light eve. Preview, then apply: every session shows its goal.
4. Each session has an **Ôn tập** button that opens practice on exactly that lesson:
   spaced-repetition flashcards, two-way multiple choice and worked problems. Claude can
   generate the study pack from the same files.

## Features

- **Daily lessons like a teacher's plan**: language subjects get N words + one grammar point (form, examples, varied exercises) per day; problem subjects get one problem type per day (theory, tips, worked examples step by step, exercises with step-by-step diagnosis of the first wrong step); every session ends with a 15-minute test.
- **Plan from materials**, offline or with AI, applied to the calendar in one click.
- **Missed-session re-planning**: sessions that passed without being ticked are listed once; one click marks them done or moves their work to the next sessions (reviews merge first, mock exams and exam days never move).
- **Review dashboard and streak**: per subject, cards due today and cards mastered, updated live while you practise; a day counts towards the streak with one ticked session or 10 reviews.
- **Quick tick and weekly review**: a session that just ended asks "done?" in one tap; the Sunday review shows completion per subject, reviews, streak, most-missed items and which subject to prioritise first.
- **Mistakes notebook**: everything you answered wrong, still-weak first, with a focused drill and a copy-ready list for the plan's "lỗi hay gặp" page.
- **Practice window**: Leitner spaced repetition (0/1/3/7/14 days), quiz that targets weak cards,
  problems with answer then solution, Japanese text-to-speech, keyboard shortcuts.
- **Study packs** are JSON files in a folder you choose, so course content stays yours and out of
  the app; an external local study app (HTML) can be linked from a pack.
- **Automatic daily plan**: school hours, evening self-study, breaks and bedtime, generated from a few settings.
- **Unsplittable sessions** for video courses: a 2-hour lesson is never cut in half.
- **Alternating courses**: school days take one video course, rotating day by day; the rest day takes all of them.
- **Ratio-based revision**: the remaining time is shared between school subjects by weight, balanced across the week.
- **Exam prep plans**: enter an exam (PE and/or FE, date, time) and StudyFlow schedules daily timed PE practice, an FE study day and a light review on the eve, in place of the video course; exam-prep nights end on time.
- **Exam awareness**: a subject with an exam within 14 days automatically gets more time.
- **Full-hour revision** on ordinary days: each subject gets its whole daily quota and the evening extends to fit (switchable to "fit inside the evening").
- **Recovery day**: the weekly day off has its own template (later wake-up, weekly consolidation, early night) so Monday starts rested.
- **Reminders**: native Windows notifications before and at the start of each block, running from the system tray.
- **Starts with Windows**, toggleable in Settings.
- **Daily goals**: import a study-plan file (`{"app":"StudyFlow","kind":"goals","goals":{"YYYY-MM-DD":{"subjectId":"goal"}}}`) and each session shows what to cover that day.
- **Progress tracking** per subject per week, plus JSON backup and restore.
- **Sleep warning** when the configured schedule leaves less than 7 hours of sleep.

## How the planner decides

| Rule | Why |
|---|---|
| Focus 50 min, short break 10, long break 25 every 3 sessions | Sustained attention drops after ~50 min; regular breaks keep later sessions useful. |
| Continuous subjects are placed first, as one block | Video lessons lose context when split. |
| Leftover minutes carry to the next day within a week | Rounding to whole sessions would otherwise favour the same subject every day. |
| Never the same revision subject twice in a row | Interleaving subjects improves retention compared to blocking. |
| Recovery day ends with a weekly self-test and an early bedtime | Retrieval practice consolidates the week; sleep is when it is stored. |

| Study plan: learn by size, recall units from 1 and 3 sessions back, second pass, mock, light eve | Spaced retrieval beats re-reading; balanced days (linear partition) avoid overload. |
| Flashcards in Leitner boxes, missed cards return the same session | Practice effort goes to what you actually forget. |

The rules live in pure modules with no UI code, covered by tests:
[`scheduler.js`](src/core/scheduler.js) (calendar), [`planner.js`](src/core/planner.js) (study plan),
[`outline.js`](src/core/outline.js) (units from documents), [`srs.js`](src/core/srs.js) (spaced repetition).

## AI and privacy

AI is optional. With an Anthropic API key (Settings → AI, encrypted with the OS keychain via
Electron `safeStorage`, never exposed to the page), the files you pick are sent to Claude
(`claude-opus-5-5`, structured JSON output) to split units or generate a study pack. Usage is billed
to that key. Without a key every other feature works offline.

## Project structure

```
src/
  core/scheduler.js     planning rules (pure functions, runs in Node and the browser)
  main/main.js          Electron main process: window, tray, notifications, autostart
  main/preload.js       the only bridge between the page and Electron
  renderer/             UI: index.html, app.js, style.css
assets/                 icon.svg (source) and generated icons
scripts/build-icons.mjs renders icon.svg into png/ico
test/                   node:test unit tests for the scheduler
```

## Development

Requires Node.js 20+.

```bash
npm install
npm start          # run the app
npm test           # run scheduler tests
npm run icons      # regenerate icons after editing assets/icon.svg
npm run dist       # build the Windows installer into dist/
```

The renderer also runs in a normal browser (serve `src/` and open `renderer/index.html`);
it then falls back to web notifications.

## Data

Settings and progress are stored locally in the app's own storage
(`%APPDATA%/StudyFlow`). Nothing is sent anywhere. Use **Settings → Backup** to export a JSON file.

## License

MIT
