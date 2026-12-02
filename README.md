# Siita — Live Multiplayer Quiz Platform

Siita is a browser-based quiz game for live groups. A host selects a published quiz and shares a six-digit PIN. Players join with a nickname, answer timed multiple-choice questions, earn speed-based points and compete on a live leaderboard.

## Features

### Player experience
- Join a live room using a six-digit PIN and nickname
- Four-choice questions with a server-controlled countdown
- One answer per question
- Instant answer feedback and live leaderboard
- Final podium and rankings
- Clear connection feedback if the game server becomes unreachable
- Restore a player's nickname, score and current game state after a temporary disconnect or backend restart

### Host experience
- Create a room from a published quiz
- Share the room PIN and see players join live
- Start the game, move between questions and end a session
- Reclaim a host session after reconnecting or a backend restart
- Server-authoritative timer and scoring, with active game state persisted in PostgreSQL

### Admin workspace
- Secure admin sign-in (bcrypt password hashes and JWT sessions)
- Create, publish and unpublish quizzes
- Add, edit and remove questions (with historical-game safeguards)
- Import questions from CSV or Excel with a preview before confirmation
- Preserve historical reports by locking a quiz's question set after its first game session; create a new quiz for a revised question set
- Review recent game sessions and player scores

## Technology
- Frontend: React 19 + Vite
- Backend: Node.js + Express
- Real-time: Socket.IO
- Database: PostgreSQL
- Authentication: bcryptjs + JSON Web Tokens, with sign-in rate limiting
- Security: Helmet HTTP headers and bounded Socket.IO message sizes
- Bulk import: SheetJS (CSV and XLSX)

## Repository layout

```
siita/
├── client/                 # React player, host and admin application
├── server/                 # Express API and Socket.IO game server
└── docs/
    └── question-import-template.csv
```

## Question import format

Use the sample file at `docs/question-import-template.csv`. Upload a `.csv` or `.xlsx` file. The first worksheet (or CSV header row) must contain:

- `question_text`
- `option_a`, `option_b`, `option_c`, `option_d`
- `correct_option` (A, B, C or D)
- Optional `time_limit` (5–60 seconds)

The importer validates each row, reports how many were imported and skips invalid rows. Maximum upload size is 2 MB.

## Environment variables

### Backend (Render or local server)

| Variable | Purpose |
|---|---|
| `PORT` | Server port; Render supplies this automatically |
| `CLIENT_URL` | Frontend origin; comma-separated origins are supported |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Long, random secret (at least 32 characters) |
| `ADMIN_EMAIL` | Initial administrator email |
| `ADMIN_PASSWORD` | Initial administrator password |
| `PGSSL` | Set to `true` if your PostgreSQL provider requires SSL |

The first administrator is created when the database is initialised and both admin variables are provided. Choose a unique, strong password and never commit real secrets to this repository.

### Frontend (Vercel)

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | Public base URL of the deployed backend, without a trailing slash |

## Deployment plan

- Backend service: Render, with the service root directory set to `server` and start command `npm start`.
- Database: managed PostgreSQL, connected through `DATABASE_URL`.
- Frontend: Vercel, with root directory `client`, build command `npm run build` and output directory `dist`.
- Set the backend `CLIENT_URL` to the deployed Vercel URL and the frontend `VITE_API_URL` to the deployed backend URL.

See [docs/deployment-checklist.md](docs/deployment-checklist.md) before deployment.

## Backend tests

From the `server` directory, run the built-in Node.js test suite with:

```bash
npm test
```

The initial unit tests cover the speed-based scoring formula.

## Important game rules

- The server owns the question timer and answer acceptance window.
- Each player can submit only one answer per question.
- Correct answers receive between 500 and 1,000 points based on response speed; incorrect and unanswered questions receive zero.
- Correct answers are not sent to players until the question results are revealed.
