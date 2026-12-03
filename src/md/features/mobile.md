# Feature: Mobile App

A phone app for iOS and Android. The code is in `mobile/`. It is a Flutter project.

## Decisions

- The app is a CatChat chat client. A phone cannot run pi (pi needs Node and a project folder), so the app has no file tools, no sandbox, no modes, and no undo.
- The app talks to CatChat directly: `GET /v1/models` for the model list and `POST /v1/chat/completions` with `stream: true` for the answer.
- Flutter, because one code base makes the iOS app and the Android app.
- The app is named "catai", the same as the desktop app. The bundle id is `edu.montana.catai`.
- The endpoints, the default model, the preferred models, the hidden models, and the model notes are a copy of `src/catchat/config.ts` in `mobile/lib/config.dart`. Change the two files together.
- Sign-in has the same two options as catatui (see [sign-in.md](sign-in.md)):
  1. MSU SSO with CatChat App Connect. The app opens the `/connect` page in the system sign-in sheet (`flutter_web_auth_2`: ASWebAuthenticationSession on iOS, a Custom Tab on Android). The sheet is Safari or Chrome, so Paste, password AutoFill, and the MFA prompts work as in the browser. The redirect address is `http://127.0.0.1:53682/callback`. The sheet can stop only at an app address, so while the sheet is open, the app listens at the redirect address (`LoopbackForwarder` in `auth.dart`) and sends the redirect on to `catai://callback`. That closes the sheet, and the app reads the code. Then the app sends the code and the PKCE S256 verifier to `POST /connect/token`. App Connect needs no change.
  2. The student makes a key at catchat access and pastes it. `cleanKey` does the same clean-up as catatui.
- The app sends the key to `/v1/models` before it saves the key.
- The key is in the secure storage of the phone (Keychain on iOS, Keystore on Android), not in a file.
- The app sends the key name `catai-mobile` to App Connect, so the key is `<username>_catai-mobile`.
- The chats are JSON files in the app documents folder, one file for each chat. The chat name is the start of the first message.
- The answer shows as markdown. The app shows HTML in the answer as text.
- Tables: a wide table scrolls to the side. Before the app shows an answer, `fixTables` (`mobile/lib/markdown.dart`) repairs tables that the markdown package refuses: a divider row with a different number of columns than the header, and empty lines between the rows. Models write such tables, and they showed as raw text with `|`.
- Code blocks: a monospace font (Menlo on iOS, `monospace` on Android), the language name, and a Copy button. A long line scrolls to the side.
- Each complete answer has a Copy button below it. It copies the markdown text.
- The answer text is selectable with a long press (`SelectionArea`). The app does not use selectable text widgets in the answer: they take the drag, and then a wide table or a long code line does not scroll to the side.
- The thinking of the model is hidden. The app shows "Thinking..." until the answer starts.
- The system prompt is short: the assistant is CatChat for Montana State University students, and it gives the date.
- The app has the MSU light and dark themes (MSU blue and gold). It follows the phone setting.
- Each dependency version is exact.
- The app icon is `desktop/build/icon.png`, the same as the desktop app. `dart run flutter_launcher_icons` in `mobile/` makes the iOS and Android icons from it.
- The app uses the old material library (`package:flutter/material.dart`), because `flutter_markdown_plus` uses it. Flutter 3.47 moved the library to the `material_ui` package. Change the imports when `flutter_markdown_plus` changes.

## Screens

- Sign-in: the logo, "Sign in with your MSU account", and "Paste a key".
- Chat: the messages, the message box, Send (Stop while the answer comes), and the model name in the top bar. A tap on the model name opens the model menu.
- A new chat shows three starter prompts. With the keyboard up, the start screen scrolls so that the prompts stay above the message box. A tap puts the start of a question in the message box, and the student completes it.
- Model menu: a sheet that the student can drag up. The drag handle is in the list of the sheet. The handle of `showModalBottomSheet` is not a part of the sheet that changes size, so a drag up on it did nothing. Each row has a name for students (`modelNames` in `config.dart`), the note, and the CatChat id. The current model has a check mark and a highlight. The order is: the preferred models, then the other models, then the models for one special task (`specialistModels`).
- On iOS, Return on a hardware keyboard sends the message, and Shift+Return makes a new line. The screen keyboard is not changed: its Return key makes a new line. On Android the hardware Return key is not changed, because some screen keyboards send the same key event.
- Send and Stop give a light haptic tap.
- Drawer: New Chat, the saved chats, and Sign Out. Each chat has a menu button with Delete. A swipe to the left also deletes the chat. Sign Out asks first, then removes the key, the saved model, and all chats from the phone, so a different student starts clean.

## Demo mode

- Demo mode is for the demo with mock data (see [mobile-demo.md](mobile-demo.md)). It is off by default.
- It is a build setting, like `--demo-mode` on the desktop: `flutter run --dart-define=CATAI_DEMO=true` (the same option for `flutter build`). A student cannot turn it on in a normal build.
- In demo mode, the top bar and the drawer show a "DEMO" badge, and a new chat shows the note "Demo: the student data is mock data."
- Demo video: a tap on the DEMO badge (top bar of the chat and of Classes, and the drawer; not the badge on the plan card) plays a 43 s video of the demo in a popup (`demo_video.dart`, `video_player`). The video is `assets/demo/demo_video.mp4` (480 × 1172, H.264, no sound, captions in the video, 2.3 MB). It was recorded in the iPhone simulator on 2026-11-19 with the demo questions, Classes, and Advising; the key name in the drawer is blurred. A tap on the video pauses it; at the end, a tap plays it again. The full 2.5 minute video is in `tmp/demo-video/` (not in git). `integration_test/demo_video_test.dart` checks on a device that it plays.
- In demo mode, the starter prompts of a new chat are the seven demo questions (`demoQuestions` in `demo_tools.dart`), with names from the mock data. A tap puts the full question in the message box.
- `demoBuild` in `config.dart` reads the setting. `AppState.demo` has the value, so the tests can set it.

## Mock tools (demo mode)

The fake end points of the demo. Only in demo mode. See [mobile-demo.md](mobile-demo.md) for the decision.

- The app sends a `tools` list with each chat request (OpenAI function tools). The model answers with tool calls, the app runs each tool on the phone, sends the results back as `tool` messages, and asks again. At most 5 rounds for one question.
- The tools are in `mobile/lib/demo_tools.dart`. They read the JSON files in `mobile/assets/demo/`:
  - `catalog_search`: the sections of a term with instructors, seats, and course outlines. Filters: term, subject, course.
  - `vet_school_requirements`: the mock vet school, and the MSU courses for each requirement.
  - `formal_verification_paths`: classes, research labs, and other ways in.
  - `campus_activities`: events, clubs, and recreation. Filter: category.
  - `my_classes`: the student's classes with the grade so far, the work due soon, and the term dates.
  - `class_grades`: one class: the grade by category, the scale, and all assignments with scores.
  - `grade_needed`: the score on one open assignment that gives a target letter grade. The app does the arithmetic, not the model. It uses the desktop grade rule: the mean of the category percents by weight, for the categories with graded work.
  - `class_syllabus`: one class: instructor, weights, policies, schedule, and lecture notes.
  - `my_transcript`, `degree_requirements`, `student_profile`: the student's record, the status of each major requirement, and the contacts and balance.
  - `next_term_classes`: the Spring 2027 sections with seats and the student's prerequisite status.
  - `submit_plan`: sends a plan for one or more terms to the advisor (mock). See "Advising" below.
- Classes, as on the desktop: the drawer has "Classes" in demo mode. The screen (`mobile/lib/classes_screen.dart`) reads `classes.json` and shows the term, a card for each class (code, title, instructor, grade so far, next work due), the late work and the work due in the next two weeks, and the term dates. A tap on a class goes back to the chat and puts "In CSCI 305: " in the message box. There is no separate class chat: the chat with the mock tools answers questions about each class.
- Advising, as on the desktop:
  - The drawer has "Advising" in demo mode. It starts a new chat with "Help me plan my classes for Spring 2027." in the message box.
  - When the student agrees on a plan, the model calls `submit_plan`. The app does not send at once: the chat shows a plan card with each term, the course titles and credits, the warnings (a full class, a missing prerequisite, a class that is done or in progress), and the note. The student taps "Send to advisor" or "Not now". The model gets the result only after the tap.
  - The card stays in the chat with its status ("Sent to Dr. Sam Lee (mock). Confirmation PLAN-...", or "Not sent"), and the chat file saves it. Nothing leaves the phone: the advisor and the confirmation number are mock data.
  - Stop, a new chat, or a closed app while the card waits gives "Not sent". The model gets a result only after a tap on "Not now". The result says that the student chose not to send the plan yet and that it is not an error: with a shorter text, the model told the student that the plan "did not go through".
- `profile.json`, `advising.json`, and `classes.json` come from the desktop mock data. To make them again, run `node scripts/demo-data.ts` in the repository folder. Do not change them by hand.
- Each tool result starts with a "MOCK DATA" line. The demo system prompt tells the model to use the tools, to say one time that the data is mock data, and that "today" is the mock date 2026-11-03.
- The chat shows one small row for each tool call above the answer, for example "Looked up: catalog (Spring 2027, CSCI)". The rows are saved with the chat.
- The app does not save the tool results. A later question in the same chat makes the model call the tools again.
- Each date in a tool result has its weekday in a field "<key>_weekday" (`withWeekdays`), and the demo prompt gives "Tuesday, 2026-11-03". In the simulator check of 2026-11-19, the model calculated each weekday wrong without this field.
- The demo prompt tells the model to give the mock data note one time, after the lookups, and to write no text before a tool call. Before this, some answers had the note two times.
- The app removes empty lines at the start of an answer. The models often send empty lines before a tool call.
- The demo prompt tells the model to use the names of people, and "they" when it does not know a person's pronouns.
- The demo prompt tells the model to copy course codes exactly. In a check, it wrote "PHYSX 220" for PHSX 220.
- The stream parser accepts tool call arguments in parts (OpenAI) or as one object, and a call with no id.
- The mock student has no A in a class now (B, C+, B+, C). For the question "what do I need to keep an A", the tool answers for the target grade that the student names, and says if the target is not possible.

## Subtleties

- The catchat access pages work only on the MSU network or the MSU VPN. The sign-in screen says this.
- The key expires after 180 days and has no refresh token. If CatChat answers 401, the app shows the sign-in screen again.
- 14 days or less before the expiry, the chat screen shows a warning with a "Get a New Key" button. The button opens the sign-in screen on top of the chat. The old key stays until the new key is there, and the chats stay.
- The chats belong to one student. The app keeps the NetID of the key (the start of the key name). A new key for the same NetID keeps the chats; a key for a different NetID removes them first. A pasted key has no name, so it keeps the chats.
- A key that CatChat does not accept any more (HTTP 401) opens the sign-in screen with the reason. The chats stay.
- A question that the app cannot send (no model list yet) stays in the message box.
- When the chat is too long for the model (an error about the context length), the app says "This chat is too long for the model. Start a new chat to go on." and shows no Try Again.
- A picture in an answer (`![..](address)`) shows as a link, not as a picture: the app talks only to CatChat, and a request to another server would tell that server about the phone.
- Sign Out does not delete the key at CatChat: catchat access has no call for that yet. The key stays valid until its expiry.
- Stop closes the HTTP connection at once. The app keeps the part of the answer that came. The stream is not an `async*` function, because such a stream stops only at its next `yield`.
- Timeout: the chat stops with "CatChat did not answer in time. Try again." when CatChat sends nothing for 3 minutes (no start of the answer, or no next line). Each line of the stream starts the 3 minutes again, also a line with no text, so a model that thinks for a long time is not stopped. 3 minutes, not less: with a busy model, the start of an answer was seen to take 1 minute 40 seconds (2026-12-02).
- Try Again: an error from a question shows a Try Again button next to it. It sends the same question again and replaces the part of the answer that came. Stop gives no button.
- Regenerate: the last answer has a Regenerate button next to Copy. It asks the last question again and replaces the answer.
- Continue: an answer that stopped before its end says "This answer stopped early." (or "This answer reached the length limit."), and the last answer has a Continue button. Reviews of similar apps name the half answer that looks whole as a reason for one star.
  - The mark is `cut` on the message, in the chat file: "error", "timeout", "background" or "length". "length" is `finish_reason: "length"` in the stream. Stop by the student is no mark.
  - When the app leaves the screen in the middle of an answer, the file that it saves has the mark "background". If the phone ends the app, the chat says so at the next start. When the answer ends, the file is saved again with no mark.
  - Continue sends the chat and one more user message (`continueRequest` in `lib/continue_text.dart`). It names the last 60 characters of the answer and asks the model to repeat them, then go on. This message is not in the chat. CatChat has no "prefill" for an assistant message, so this is the way that works with each model.
  - `joinContinuation` joins the texts: it removes the repeat, removes a second opening of a code block, and when the model wrote the answer again from its start, takes the new text (only when it is not much shorter than the old one).
  - A change to another chat while an answer comes stops the answer, with the mark "left". Before, the half answer had no mark.
  - A Continue that fails keeps the part that is there. At most 3 Continue for one answer, and not for an answer of less than 40 characters or one with a plan card.
- Edit question: the last question has an Edit button. A dialog changes the text, and the app asks again. Only the last question and answer can change, so no later message is lost. There are no versions or branches.
- Search: the drawer has a search box above the chats. It shows the chats that have each of the words in a message; the words can be in different messages. The search is on the phone, in the chats that are in memory.
- Copy Chat: the chat menu in the drawer copies the full chat as markdown, and closes the drawer so that the "Copied" message shows. There is no share sheet: that needs one more plugin.
- Math: `$...$` and `\(...\)` in a line, `$$...$$` and `\[...\]` as a block, drawn with flutter_math_fork. TeX that it cannot read shows as text. A price is not math: the `$` at the end must have no space before it and no digit after it. Each block formula gets an empty line before and after it (`fixMath`), so formulas on lines one after the other are not drawn side by side. `\tag{1}` is drawn as "(1)" at the end of the line: the package has no `\tag`.
- Model list after a start with no network: the app has the saved model but no list. It asks for the list again when an answer comes, when the app comes back to the front, and when the model menu opens. The menu has a Try Again button, and the open menu shows a list that comes late.
- Report a Problem (`lib/feedback.dart`): in the drawer, next to an error on the chat screen, and on the sign-in screen. The student writes what went wrong; the app adds its version, the phone type, the model, the key expiry, and the last 20 error messages that it showed. The report has no key and no name. The text of the chat is in it only when the student turns on "Include this chat". Each report is saved on the phone (`problems.json`, the last 50), then the student copies it or opens an email with it. The app has no server, so nothing is sent without the student. `feedbackEmail` in `lib/config.dart` is the address of the email; it is empty until MSU names one. Sign Out removes the saved reports.
- Voice (`lib/voice.dart`): the microphone button next to Send opens a sheet for a spoken conversation. The phone turns the student's speech into text (speech_to_text), the app sends the text as a normal question with one more sentence in the system prompt (short answer, plain words, no markdown), and the phone reads the answer aloud (flutter_tts) with the markdown taken out (`speakable`). Then it listens again. A tap on the big button stops the voice or the answer and listens; silence waits for a tap; End closes the sheet. The questions and answers are a normal saved chat. `voiceOnDeviceOnly` in `lib/config.dart` is true: the speech is recognized on the phone and the sound goes to no server; a phone that cannot do that gets a message, and no voice. CatChat gets only text. Permissions: microphone and speech recognition on iOS, RECORD_AUDIO on Android.
- Campus features (demo mode, mock data): ten more mock tools in `lib/demo_tools.dart`. From `assets/demo/services.json`: `my_deadlines`, `bill_status` (with "confirm your bill"), `registration_status` (window by earned credits, advisor PIN, holds), `scholarship_status` (WUE rules). From `assets/demo/classes.json`: `due_this_week`. From `assets/demo/campus.json`: `dining` (halls, cafes, meal plan, CatCash), `campus_hours` (library, recreation, health, UIT), `getting_around` (Streamline buses, parking), `tutoring_help` (by course), `basic_needs` (food pantry, counseling, the line for a crisis). The place names are real MSU places; the hours, menus, amounts and dates are sample values, and each file says so. The two files are written by hand and agree with the generated files (a test checks the tuition amount, the registration day, the GPA and the credits). The demo prompt tells the model: never a date, a time or an amount that is not in a tool result; name the MSU office to confirm money and registration answers; for a crisis give the `if_in_danger` line first.
- Today card (`lib/today_card.dart`, demo mode): the first thing on the empty chat. It shows the classes of the mock day and three numbers (work due this week, the next deadline, CatCash). It reads the mock data with no question to the model. A tap on a number puts a question in the message box. With no data it shows nothing. The app stays one chat with a drawer: no tab bar while the campus data is mock.
- Copy (`lib/copy_text.dart`): a review of a similar app (Go Blue, 2 stars) said that it could not copy a part of an answer, and that the copy was full of ** and ##. So: Copy answer and Copy Chat give plain text (`toPlainText`): no markdown marks, bullets as "•", a table with a tab between the cells (it pastes into a spreadsheet), code as it is, a formula as its TeX source, a link as "text (address)". The menu next to Copy answer has Select Text and Copy as Markdown; the chat menu has Copy as Markdown too. The clipboard has plain text only: text with formatting for Word or Google Docs needs native code, and is not done.
- Selection: an answer is selectable in its place when it is complete (`AnswerSelection`), not while it comes: a rebuild during a selection can break it. A selection over more than one paragraph has no line breaks in the copy (a limit of Flutter's SelectionArea), so the Select Text screen shows the plain text of the answer as one selectable text. The language name and the Copy button of a code block are not in a selection.
- First screen: the same review said that the top quarter was the brand and buttons. In demo mode the Today card is one line ("Today · 1 class · 7 due · $42.15") that opens on a tap; the app keeps the choice. There is no logo with the card. More than four starter prompts are one row that scrolls to the side (`StarterChips`).
- Wide window (`ChatLayout`): the same review said that the screen did nothing more on its side. From 700 points of width (a phone on its side, a tablet) the chat list is a fixed panel of 300 points on the left, and there is no drawer and no drawer button. `ChatDrawer(panel: true)` is the same widget as the drawer; it does not close on a tap. The chat has a limit of 760 points on its width, about 80 characters in a line.
- Reliability (from reviews of similar apps: the top reasons for one star are sign-in loops, a start screen with no end, unclear errors, and an answer that is lost when the app leaves the screen):
  - Start: each step of `AppState.load` is guarded, with a time limit. A saved sign-in that cannot be read (for example after a restore of the phone) opens the sign-in screen with the reason; the chats stay. Chats that cannot be read give a message, not a spinner. With no folder for its files the app shows "catai could not start" with Try Again (`StartProblemApp`). An error that the code did not expect goes in the problem log as its kind only (its text can have words of a chat).
  - Errors (`AppState.plainError`): the screen has plain words: what happened, whose side it is on, one thing to do. HTTP 429 and 503: "CatChat is busy right now. Try again in a minute, or select another model." HTTP 500 and more, or an error in the stream: "CatChat has a problem right now. It is not your phone. Try again later." Other statuses: "CatChat could not answer this (error N)." A network error: the "Cannot connect" text. A fault of the app: "catai had a problem." The text of the server and the kind of the exception go to the problem log (Report a Problem) and to the request log (Diagnostics), not on the screen.
  - Off the screen: an answer that stops with an error after the app left the front says "The answer stopped because catai was not on the screen", not "check your network". The part that came stays, and Try Again is there. There is no Continue yet.
  - The screen stays on while an answer comes (wakelock_plus), for at most 5 minutes: when the phone locks, the answer stops.
  - A chat file has the version of its format ("v"). A file with a higher version is from a newer catai: this catai does not show it and does not change it.
- Screen reader: one sentence when the wait starts ("CatChat is thinking.") and one when it ends ("The answer is ready.", or the error). The text of the answer is not read while it comes. A question has the label "You asked" and an answer "CatChat answered". The error line is a live region.
- After a test of the new build as a hard reviewer (2026-12-02):
  - In the fixed panel of a wide window, and in a drawer on a low screen, Settings, Report a Problem and Sign Out are the end of the list, not three fixed rows: with the keyboard up the fixed rows did not fit.
  - A table of up to three columns fits the width of the screen, with its text wrapped in the cells (`widestTable`). A wider table keeps its columns and scrolls to the side.
  - A formula in a line is a part of the text of its paragraph (`inlineFormula`), so the text after it does not start a new line.
  - In a copy, a formula is text that a person can read (`texAsText`): "(a)/(b)" for a fraction, "√(x)", "·", "≤", Greek letters. A command that the app does not know stays as it is.
  - The Select Text screen shows a tab as four spaces. The row of starter prompts fades out at its right end, as a sign that there are more. The Today card says "CatCash $42.15", has its class times with AM and PM, and has its height before its data comes. Settings and Diagnostics are inside the safe area (the camera of a phone on its side). The model menu has the name and the note of a model, not its id.
- After a review of the code (2026-12-02), each with a test in `test/review_fixes_test.dart`:
  - A sign-in with a different NetID removes the saved reports and the request log too, not only the chats: a saved report can have the text of a chat.
  - The text of an error from the server is in no log and no report: it can repeat the words of the student. The logs have the kind of the error ("HTTP 500", "no answer in time").
  - Regenerate and Edit keep the old question and answer until the new answer has text. With no new answer (no network, an error, Stop before the first word) the old ones come back.
  - The voice conversation does not start the microphone after its sheet is closed. A model test in Diagnostics stops when the screen closes. A chat that the student only reads keeps its date. `fixMath` does not take the end mark of a formula as a new formula. A copy does not change code.
- Accessibility (an audit against WCAG 2.1 AA, 2026-12-02; checked with Flutter's semantics tree, not yet with VoiceOver or TalkBack on a phone):
  - An answer is a group with its parts as nodes of their own, in their order, after a heading "CatChat answered" (a screen reader can jump from answer to answer). A question is text with the label "You asked".
  - A formula has its words as its label (`texAsSpeech`: "x equals a over b squared"), not its TeX.
  - The error line has the full width and a limit on its height, with its buttons under it: at the largest text size a row left no room for the chat.
  - A link in an answer has the colour of the theme and a line under it (the blue of the package had a contrast of 2.84 to 1).
  - Edit, Copy, Regenerate and the Copy of a code block have the full size for a tap. "Copied" shows for 3 seconds.
  - The sections of Settings and Diagnostics are headings. A row of the connection check is one stop: name, state, expand. The DEMO badge, the Today line and its three numbers have their tap in the semantics tree, for switch control. The sign-in error is a live region.
  - In the voice conversation the app does not send its "thinking" and "ready" sentences to the screen reader: they would go into the microphone.
  - Not done: a table is read cell by cell with no column names; the headings inside an answer are not headings for a screen reader; the Classes screen overflows at 200% text.
- Settings (`lib/settings_screen.dart`): in the drawer. About (version, key expiry, privacy) and Advanced with Diagnostics. Things for every day (the model menu, Try Again) stay on the chat screen.
- Diagnostics (`lib/diagnostics.dart`): why CatChat does not answer. Top to bottom: one sentence with an icon (the first step that failed, with what to do); the connection check; the recent chats; Copy Report and Report a Problem.
  - Connection check, from the phone outward. Four steps run when the screen opens, and they make no work for a model: the phone is online (the name montana.edu is found; when it is not found but the phone has a network address, the text says that the network does not find web addresses, not that the phone is offline); the phone can reach CatChat (the name of the API host is found, and `/health/liveliness` answers; slower than 2 s is a warning); CatChat is running (HTTP 500 or more is a failure; a 404 or 401 is still an answer); you are signed in (`/v1/models` with the key; 401 is a failure; a key with 3 days or less is a warning). After a failure the next steps are "not checked". A name that is not found on a phone that is online means the campus network or the VPN is needed, and the text says so.
  - The model test runs only on a tap: it is work for a shared model. It sends the fixed words "Say OK", measures the time to the first text, and closes the connection. First text in 10 s is OK, later is a warning ("slow, it works"), none in 60 s is a failure. The same model can be tested again after 60 s. It is not in the chat and not in the request log.
  - Recent chats: one line for each question (`RequestLog`, the last 50, in `requests.json`): time, model, result (Answered, Slow when the first text came after 30 s, Stopped, Failed, Timed out), total time, time to the first text, HTTP status, the number of requests (tool rounds), the CatChat call id (`x-litellm-call-id`), the error, and if the app left the front. No message text and no key. `api.dart` fills a `RequestTrace` for each request. Sign Out removes the log. Report a Problem adds the last 10 lines to its report.
  - Each state is an icon, a word and a colour, and each row has one label for the screen reader. The result of the check is read aloud one time when it ends.
- The app saves a chat after each complete answer, and after Stop.
- On iOS the sign-in sheet is ephemeral (`preferEphemeral`): it keeps no cookies, so a different student can sign in on the same phone, and iOS does not ask "catai wants to use ... to sign in". Password AutoFill still works.
- On Android the sign-in is a normal Chrome Custom Tab, not a private one. In a private tab, catchat-access lost its cookie during the Microsoft and Duo steps: it showed "Invalid state parameter", or its Key Manager page instead of "Create key". So MSU cookies stay in Chrome on an Android phone.
- On Android, a foreground service (`SignInKeepAliveService.kt`, started from `sign_in_keep_alive.dart`) runs while the sign-in tab is open, with the notification "Signing in to CatChat". Without it, Android freezes the app behind Chrome and closes its sockets within seconds, and the redirect to 127.0.0.1 fails with ERR_CONNECTION_REFUSED. The service stops when the tab closes. If it cannot start, the sign-in goes on without it.
- iCloud Private Relay on the iPhone blocks the MSU sign-in page in the sheet. Turn it off for the sign-in.
- Signed in on the Android emulator (Pixel 7, Android 16) with MSU SSO, Duo, and "Create key", 2026-12-01.
- Before the sheet opens, the app sends one request to the catchat access page (`signInPageProblem` in `auth.dart`, 8 s limit). If the page does not answer, the app does not open the sheet, and the sign-in screen shows the error and the network note. Before, the sheet showed only the browser's own error page.
- iCloud Private Relay can stop the MSU page in the sheet, also on the MSU network: the sheet is Safari, and Safari sends the page through the relay. The app's own check does not use the relay, so it cannot see this problem. If the sheet does not load the MSU page, turn off Private Relay (Settings > [name] > iCloud > Private Relay), or turn off "Limit IP Address Tracking" for the Wi-Fi network. Found on the human's iPhone, 2026-11-19.
- iOS can close the app's listening socket while the app is in the background (Apple TN2277), for example while the student approves the sign-in in the Authenticator app. Each time the app is active again during a sign-in, it checks the listener at the redirect address, and starts it again if it is gone (`LoopbackForwarder.ensureListening`).
- Each error in a sign-in shows under the buttons. Before, an error that was not a `SignInError` stopped the spinner with no message.
- Close (or Cancel) in the sheet goes back to the sign-in screen with no error. The listener at the redirect address stops when the sheet closes.
- If the redirect port is in use, the sign-in shows an error instead of a crash.
- Before 2026-11-19 the sign-in was a web view in the app (card-9). A long press for Paste was hard to hit there, and password AutoFill did not show, so the app now uses the system sheet.
- Demo mode: a tool result goes to the model as compact JSON (no spaces and line breaks). It is about a fifth smaller, and the room of a model is small.
- A start less than 10 minutes after the last change of a chat opens that chat (`reopenWithin`). Android Back on the chat screen closes the app, and the phone can end the app in the background: the student comes back to the same chat, and to Continue. A later start is a new chat.
- The message box loses the focus before the drawer, the model menu, a dialog or Select Text opens. On Android the keyboard came back each time one of them closed.
- Send moves the chat to its end: the student can be far up in the chat.
- Copy shows no "Copied" on Android: Android 13 and later shows its own message, and the two covered the message box.
- A phone on its side with the keyboard up has no room for the error text: the error shows when the keyboard closes. Before, the message box left the screen.
- Large text: the drawer pins Settings, Report a Problem and Sign Out only when the height divided by the text scale is 500 or more; the drawer head has no DEMO badge above a scale of 1.3; the "Connection check" heading and its button are a Wrap; the closed Today line has up to four lines.
- Background: an answer goes on while catai is not on the screen (`lib/answer_keep_alive.dart`, channel `catai/answer_keep_alive`, no package).
  - Android: `AnswerKeepAliveService`, a foreground service of the type `shortService`. It starts when the app leaves the screen while an answer comes (`onHide`), not with each question, so there is no notification for each question. It stops when the answer ends or the app comes back. Android gives it about 3 minutes, the time limit of an answer. It needs no new permission. The sign-in service is not used for this: its type and its text are for the sign-in.
  - iOS: `beginBackgroundTask` in `AppDelegate.swift`, from the start of an answer to its end (Apple: begin before the work). iOS gives about 30 seconds; the time is not in Apple's documents.
  - After that time, or when the phone refuses, the answer stops as before: the mark "stopped early", and Continue.
  - Tested on the Android emulator, 2026-12-03: Home 4 s after the start of a 900-word answer; the service was in the foreground; 35 s later the answer was complete with no error. Not tested: iOS on a phone (the simulator is not a proof), a locked screen, a change of network.
- Rename and Pin in the menu of a chat. The name (`name`, at most 80 characters) and the pin are in the chat file. An empty name gives the first title again. Pinned chats are first in the list (`Chat.order`). Rename and Pin do not change the date of the chat.
- The model that wrote an answer is in the chat file (`model` on the message), and its name shows next to the buttons of the answer.
- Draft: each chat has its own text in the message box while the app runs. The text of the open chat is saved (`draft.txt` next to the chats) when the app leaves the front, and it is there at the next start. Sign Out deletes it.
- Under the message box: "CatChat can be wrong. Check important facts." (`canBeWrong`). The CatChat page of MSU says that CatChat is experimental and can be inaccurate; MSU can change the words.
- The system prompt (not in demo mode) has the weekday, says that CatChat cannot search the web or see MSU systems, that its MSU facts can be old, and that it must not invent sources. Reviews of campus assistants name old office hours and sources that do not exist.
- While an answer comes, the screen is told of new text at once and then at most each 60 ms (`_textCame` in `app_state.dart`). Before, each piece of text built the whole chat screen again: 21 to 131 ms for one build in a test, with up to 100 pieces in a second (`tmp/research/2026-12-03-round5-performance.md`).
- Start time: the read of all chat files is not the slow part (190 ms for 1000 chats on the Mac). The 12 to 15 s start and the 300 MB are from the debug build; a release build had 88 MB. Not measured: the start of a release build on a phone.
- Fixes from a review of the code, 2026-12-03:
  - The text that was not sent does not go to the next student: a sign-in of another student, a key that stopped and Sign Out clear it, and a save after Sign Out does nothing.
  - The start opens the newest chat, not the first of the list (the first can be an old pinned chat).
  - Android ends an app that stops a foreground service before the service called `startForeground`. An answer can end a few milliseconds after the service starts. So `stop` stops only a service that runs; a service that still starts stops itself (`wanted` in `AnswerKeepAliveService`).
  - Continue: a quote of the answer stays; the repeat of the old end does not show a second time while it comes; no Continue for an answer that used a lookup (the request has no tool results).
  - "Copied" shows on Android 12 and earlier (`androidSdk`, read at the start through the channel).
- A key that CatChat refuses (HTTP 401) while a question waits: the question goes back to the message box and is there after the new sign-in. Before, it stayed in the chat with no answer and no Try Again. The app does not refuse a key by its own date: for a pasted key the date is a guess.
- The sign-in screen has "The sign-in page does not load?" with the known causes (`signInHelp`: Private Relay, content blockers, VPN, date and time, Duo update). A sign-in error that is not a `SignInError` shows plain words; only its kind goes to the problem log.
- Voice: a web address, an HTML tag and an emoji are not read aloud. The screen stays on while the voice sheet is open.
- A model with no name in the app shows its id without the organisation and the file format ("Qwen3.8-Flash-Next").
- Fixes from the test on the iPhone simulator, 2026-12-03:
  - Continue put words two times at the join in 2 of 4 tries. Now three characters of repeat are enough, and a repeat that starts in the middle of the old end, or corrects its last characters, is found (`joinContinuation`).
  - The start opens the chat that was open when the app left the front (`open.txt` next to the chats, with the time), also when the student only read it. With no note, the newest chat, as before.
  - The text of the message box is also saved one second after the last key: a phone can end the app with no warning.
  - A last question with no answer (the student went to another chat while CatChat was thinking) has an "Ask again" button.
  - The line under the message box has up to three lines.
- Fixes from the test on the Android emulator, 2026-12-03 (the test stopped early; its screenshots are in `tmp/coverage/2026-12-03-round6-android/`):
  - A slow start showed "catai could not read your saved sign-in" and the sign-in screen, with the key still on the phone: the read took more than the 10 s that the start waits. Now a read that ends late signs the student in, when they did not sign in in the time between. A read that fails is as before.
  - The student reads further up while an answer comes: the text stays in its place (`_holdPlace`). The list is in reverse, so the text moved up with each new line.
  - Checked on the emulator after the fixes: Home 3 s after the start of a 1500-word answer, the service in the foreground, the answer complete 40 s later; the text held its place within a few pixels.
- Voice: a question that was heard goes to CatChat after 1.5 s ("Sending... tap to add more", `VoiceTalk.pause`). A tap in that time adds more words to the question. The phone ends the listening at a short pause in the speech, and the app cannot set that time on Android.
- The sign-in screen has "Check the Connection" (Diagnostics with no key), and two sentences on what the app is and what the tap does (`signInIntro`).
- "Report This Answer" in the menu of an answer opens Report a Problem with a note for the answer, and with the chat in the report (the student can turn that off). Google Play asks for a way to report the output of an AI in the app. The report still has no place to go: `feedbackEmail` is empty.
- iOS: `ITSAppUsesNonExemptEncryption` is false in `Info.plist` (the app uses only HTTPS of the system).
- Fixes from the second review of the code, 2026-12-03:
  - `_holdPlace` used the length of the whole list, which Flutter guesses for messages that are not on the screen: the text jumped by more than the answer grew. Now it uses the growth of the box of the last message, one time for each frame.
  - `joinContinuation` deleted text of the answer that looked like a repeat: "end", "}", "</div>" or a table row after a complete line, a last "}" at the end of the answer, the next row of data. Now: after a complete line there is no short repeat; a short repeat must be a word; the "repeat is not complete yet" rule is only for the time while the text comes (`done`); a corrected repeat can lose only one or two marks, no letter and no digit. A new text that starts on a new line keeps its line break.
  - The screen stays on while the voice sheet is open, also when an answer ends.
  - Voice reads "a<b and c>d" and "List<String>" as text: only real HTML tags go.
  - A slow read of the saved sign-in does not sign in the student of before when a new sign-in has started.
  - No "Ask again" under an error that has no Try Again by design (the chat is too long).
- Fixes from the device tests of round 7, 2026-12-03 (`tmp/coverage/2026-12-03-round7-android/`, `-ios/`):
  - The text that was not sent in a chat is in the file of the chat (`draft`), so it is there after the phone ends the app, also for a chat that is not open. A sent question clears it. `draft.txt` is still the text of the open chat, also of a new chat with no file.
  - A new chat is under the pinned chats in the list.
  - The Rename dialog starts with the name, or the title without its "..." at the end.
  - An answer that is only a number with a point ("51.") shows as text, not as an empty list item (`fixBareNumbers`).
  - The line under the message box needs more room at a large text size: a phone on its side with the keyboard up and 200% text had a stripe of 8 pixels.
  - At a large text size a chat title in the drawer has two lines. Ask again and Edit under a question are in one row.
  - Tested and good on the emulator: Continue after a cut of the network, 3 of 3 (prose, a list of 60 items, 190 lines of code); a change of chat in an answer; the start with the same chat; Rename and Pin; the text that holds its place while an answer comes.
- Round 8, 2026-12-03. From an audit of the older code:
  - A stream that closes with no end mark (no finish reason and no DONE line) is an answer that stopped early, with Continue. A proxy can close a stream in the middle of an answer with no error.
  - A line of the stream that is not an object (a ping, a number) has no text and is no error.
  - The detail of a failed model test in Diagnostics has the kind of the error only. The text of the server can name the key, and the detail goes into the report. The sign-in errors show no text of the server.
  - Android: `data_extraction_rules.xml` stops the copy of the chats to a new phone and to the cloud (Android 12 and later copies app files also with `allowBackup` false).
  - The owner of a key is the part before "_catai-mobile", in lower case. An end date of a key as a number is read as seconds.
- From the third review of the code:
  - Continue: a "```" alone is the end of the code block and stays (only a second opening with a language goes). A new text that starts with a line break is a new line: no short repeat there, and after a complete line only a repeat of all 60 characters counts. The empty lines at the start of the new text stay (a new paragraph). No space before a mark. A half repeat at an error is not text of the answer.
  - `fixBareNumbers` is only for an answer that is a number and a point and no more: in a list that still comes, "2." alone in a line is the next item.
  - The text of a chat in its file is cleared when the chat opens (the message box and `draft.txt` have it then).
  - Report This Answer names the start of the answer in the note.
- From a test of about 100 odd answers on the answer view (`tmp/research/2026-12-03-round8-render-audit.md`; `cleanAnswer` in `lib/markdown.dart`, for the screen and for Copy):
  - The reasoning of a model in a think block is not shown, not copied and not read aloud.
  - HTML tags: a br tag is a line break, sub and sup are plain text, b and i are bold and italic, span and details and the like go. Before, they showed as text.
  - One tilde is text ("~5 minutes"). Bold next to a mark with no space after it ("Note:" in bold, then text) gets a space, so markdown does not show the stars. A bar in code in a table row stays in its cell.
  - A code block ends with a fence of its own kind and length (`FenceTracker`): the code in a block with four backticks or with tildes does not change.
  - A formula block is one line for markdown (an empty line or a line that starts with a plus or a minus cut it). "align", "equation" and a label are drawn as "aligned" (`texForScreen`). An escaped bracket after a letter is no formula. A formula in a line that is wider than the screen scrolls to the side.
  - A line break of the answer is a line break on the screen (`softLineBreak`). A table that follows an empty line gets its width from the repaired text. A link with no scheme opens as https, and a mail address opens the mail app.
- From the device test of round 8 (`tmp/coverage/2026-12-03-round8/`):
  - The open chat is noted at each change of chat (`open.txt`), not only when the app leaves the front. After the phone ended the app with no warning, the start was a new chat with the text of another chat in its message box. When a later start is a new chat, the text goes to the chat that was open.
  - "Continuing..." shows after Continue until the first new text: the model repeats the old end first, which the app does not show, and the screen had only the Stop button for 15 to 20 seconds.
  - A phone on its side with the keyboard up and 200% text has less height than the message box needs (`ShortBody`): the bottom of the body stays on the screen, with no stripe. Seen on the emulator before the fix; after it, checked by a widget test only.
  - The text does not hold its place while the list still moves after a swipe (on the iPhone simulator the two fought, and the text crept).
  - The title of a chat is cut at the end of a word.

## Not Done

From the research of 2026-12-03 (`tmp/research/2026-12-03-round5-trust.md`), each needs a word from MSU:

- A first-run note on privacy: is a chat used for training, who can see it, how long is it kept.
- Thumbs down on an answer. It needs `feedbackEmail`, or a place on a server for the reports.
- A warning before a text that is too long for the model. It needs the context size of each model.

From the research of 2026-12-03 (`tmp/research/2026-12-03-round6-signin-voice.md`):

- Voice on an iPhone with the silent switch on: the answer may make no sound (no audio category is set). Not tested on a phone.
- Voice: a language setting, and "permission denied" as a different message from "no speech recognition", with a button to the Settings of the phone.
- A link to a status page when MSU names one.

For a release in the stores (`tmp/research/2026-12-03-round7-release-firstrun.md`), each needs MSU:

- A way for the reviewers of Apple and Google to sign in (a key for "Paste a key", if the API answers from outside the campus).
- An address for the reports (`feedbackEmail`), and a link to a privacy policy in the app and in the store pages.
- A written word that all models run at MSU: the notes of the models name OpenAI, Google and Alibaba.
- The signing of the release (the Android release uses the debug key; the Xcode project has a personal team), a privacy manifest, the age rating, and the declaration of the foreground services.
- Two models with the same tidy name ("org/llama-3-70b-AWQ" and "org/llama-3-70b") show the same name in the menu.

From the audits of 2026-12-03:

- iOS: the chats are in the backup of the phone (no exclusion is set). A pasted key has no owner, so the app cannot tell a second student from the first.
- The report is not shown in full before it leaves the phone; "Copy the saved reports" copies all of them.
- Rendering: a footnote in a copy, a table with a zero-width space before it, 500 list items in one answer (each piece of text builds the whole answer again).
- The space at a Continue join is a guess when the old text stopped in the middle of a word.

From the device tests of 2026-12-03:

- Voice on the iPhone simulator: one crash after End, in the start of the audio of the speech plugin (the simulator did not answer). End does not stop a start of the microphone that still runs. Needs a real iPhone.
- At 200% text, a list number with two digits breaks into two lines.

- The fit of a table for each table. Now one table with more than three columns makes each table of that answer scroll to the side. A table that scrolls has no fade at its edge.
- Diagnostics in airplane mode on the Android emulator says "no web addresses", not "offline" (the emulator keeps a network interface). Not checked on a real phone.
- At the largest text size: the DEMO badge in the top bar is cut, and words break in table cells and in the Today tiles.

From the on-device review of 2026-11-18 (`tmp/ui-review-mirror-2026-11-18.md`):


## Tested

On an iPhone 14 Pro Max (iOS 27.0.1) on the MSU network, 2026-11-18:

- The MSU SSO sign-in in the web view, with "Create key": the chat screen opens.
- Chat with streaming, the model list, Stop (the part of the answer stays), and "Thinking...".
- Tables, code blocks with Copy (the clipboard has the code), the model menu content, Return and Shift+Return on a hardware keyboard.

In the iPhone simulator (iOS 27.2) and the Android emulator (API 36): the app starts, and the sign-in screen shows.

In the iPhone simulator (iOS 27.2) on the MSU network, 2026-11-19: the sign-in sheet opens the MSU Microsoft page (the address bar shows login.microsoftonline.com). The keyboard shows the Passwords AutoFill bar. One tap in a field shows Paste and AutoFill, and Paste puts the text in. Close goes back to the sign-in screen. The app listens on the redirect port only while the sheet is open. The full MSU sign-in in the sheet (password, MFA, "Create key", then the sheet closes and the chat screen opens) works.

On the human's iPhone, 2026-11-19: the full MSU sign-in in the sheet works with iCloud Private Relay off. With Private Relay on, the sheet did not load the MSU page.

## Not Tested

- On the iPhone: the sign-in build with `ensureListening` and `signInPageProblem` (built, not installed). A sign-in that goes to the Authenticator app and back.
- On the iPhone: sign-out and a new sign-in, the light theme, the side scroll of a wide table and a long code line, and a drag up on the model menu.
- On Android: the sign-in and the chat with the real CatChat. There is no release build (it needs a signing key).
- The pasted key sign-in with a real key.
- The automatic tests use a stand-in for CatChat. The sign-in sheet and the secure storage work only on a phone or a simulator, so those tests do not cover them. `test/sso_forwarder_test.dart` covers the listener at the redirect address.

## Run

- To get the packages, run `flutter pub get` in `mobile/`.
- To run the tests, run `flutter test` in `mobile/`. The tests use no model and no network.
- `CATAI_SHOTS=<folder> flutter test --update-goldens test/screens_test.dart` saves a picture of each screen in the folder.
- The Dart line length is 160 (`analysis_options.yaml`). To format, run `dart format .`.
- The Android build needs JDK 17 or 21. Java 27 is too new for Gradle 9.5. To set the JDK, run `flutter config --jdk-dir <folder>`.
- The first Android build takes about 10 minutes, because Gradle gets the NDK and CMake.
- To run the demo, add `--dart-define=CATAI_DEMO=true` to `flutter run` or `flutter build`.
- To run on a phone or a simulator, run `flutter run` in `mobile/`. An iPhone needs Xcode and a signing team (open `mobile/ios/Runner.xcworkspace`, target Runner, Signing & Capabilities).
