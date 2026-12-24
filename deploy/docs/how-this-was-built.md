# How this was built

This project was written by its owner working with **Claude**, an AI assistant made by Anthropic, as the coder. The owner decides what to build and how it should look and behave, tries it on a real server and phone, and merges each change. Claude writes the code, the tests and the change notes, and opens the pull requests. The owner is a hobbyist, not a professional developer, and says so.

It is written down here so that anyone reading the code knows where it came from.

## How a change is made

1. The owner describes a problem or an idea, usually from a phone.
2. Claude proposes a plan for anything big, and shows a mock-up before a change to how the app looks.
3. Claude makes the change on its own branch and runs the tests.
4. Claude opens a pull request. The owner picks whether to merge it, hold it or release it.
5. Merged changes build into a container image that the owner runs on their own server.

## What the owner puts in

Claude writes the code, but the project does not run itself. The owner's part, as far as the repository shows:

- **Decisions.** Every pull request waits for the owner's choice to merge, hold or release it. Bigger changes start with a question and, for anything that changes how the app looks, a mock-up the owner picks from. The reasons for the larger choices are in [DECISIONS.md](DECISIONS.md).
- **Testing on real use.** Bugs and odd results come from the owner's own server and phone, usually as a screenshot with a short description. Several features (for example choosing the stop across the road, and how the bus recorder matches buses to trips) were changed again and again because the owner's real stops and real buses showed that the first version was wrong.
- **Questions and corrections.** The owner asks what a change does and why, says when an answer is wrong or unclear, and sets the rules the work follows (for example the release schedule, keeping personal details out of the repository, and labelling anything untested as unverified).
- **Scale.** Pull requests and issues together are numbered past 1,000, and the change log (`site/whatsnew.json` and its archive) holds roughly 660 dated entries, each written for a change the owner asked for or accepted. There are around 450 API tests and a further set of browser-code tests.

No hours are claimed. The owner has not counted them, and this page does not guess.

## How it is checked

- **Tests:** a Python suite for the API and a Node suite for the browser code run on every pull request.
- **Automatic checks:** GitHub's CodeQL code scanning, a scan of Python dependencies, and browser checks of the main screens in dark and light mode that also look for accessibility problems.
- **Secrets:** every commit was scanned for keys and passwords before the repository was made public, and new keys must never be committed.
- **The owner's own use:** the app runs on the owner's server and phone, and problems are reported from real use.

## What is still unverified

Passing tests do not prove the app works on a real timetable. Plenty is still marked unverified, and the project says so in its change notes and issues:

- Much of it has been tried only with made-up data or in a test browser, not on a real phone or real bus feed.
- The install steps have not yet been tried end to end on a clean machine ([issue 1037](https://github.com/bearded-papa/bus-tracker/issues/1037)).
- The bus recorder's matching still has known wrong matches, which is why its figures are labelled suspect.
- The code was written fast and has not had an independent human security review.

## What this means for you

Treat it as a working beta, not a finished product. Read the code before you trust it with anything that matters. If you find something wrong, an issue is welcome, and please say what you tried and on what device. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for the rules for changes and [SECURITY.md](../../SECURITY.md) for reporting a security problem.
