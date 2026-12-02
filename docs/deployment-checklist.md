# Siita deployment checklist

Deployment will be done after the application build and review.

## 1. PostgreSQL database
- Create a managed PostgreSQL database.
- Copy its connection string into the backend environment as `DATABASE_URL`.
- If the provider requires SSL, set `PGSSL=true`.
- The backend creates the required tables on startup.

## 2. Backend on Render
- Connect the `bulasio3/siita` GitHub repository to a new Render Web Service.
- Root Directory: `server`
- Runtime: Node
- Build Command: `npm install && npm test`
- Start Command: `npm start`
- Health Check Path: `/api/health`
- Add `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `CLIENT_URL` as environment variables.
- Use a long random `JWT_SECRET` (at least 32 characters).
- Set `CLIENT_URL` to the final Vercel frontend origin.

## 3. Frontend on Vercel
- Import the same GitHub repository into Vercel.
- Root Directory: `client`
- Framework preset: Vite
- Build Command: `npm run build`
- Output Directory: `dist`
- Add `VITE_API_URL` with the public Render backend URL.

## 4. Connect and smoke-test
- Update Render's `CLIENT_URL` to the Vercel URL and redeploy the backend.
- Check `/api/health` on the Render URL; it should report both `status: ok` and `database: connected`.
- Sign in to the admin workspace and create a test quiz.
- Publish it, host a game, join from another browser/device and complete a short test round.
- Test that a player who disconnects in the lobby is shown as reconnecting and can return with the same nickname.
- Disconnect a player during a question and verify that reconnecting restores their current question, remaining timer and saved score.
- Disconnect after submitting an answer and verify that the answer remains locked after reconnecting.
- Test reconnecting during the results screen and final podium.
- Disconnect the host during the lobby and during an active game; confirm the session remains available and the host can reclaim it with the saved host session token.
- Confirm that a host can explicitly end a game and that the final leaderboard is displayed.
- Confirm that reconnecting after the room's 10-minute retention period is rejected safely.
- Start a game, restart the backend process, and confirm the same PIN and room are restored.
- Verify that the active question resumes with the original end time rather than a fresh timer.
- Verify that answers and player scores submitted before restart are restored from PostgreSQL.
- Confirm the host can reclaim the room using the saved host session token and continue to the next question.
- Confirm a recently completed podium remains available for the rest of its 10-minute retention window after restart.
- Confirm the game appears in admin game history.

## Security reminders
- Never commit real environment files or passwords.
- Use a unique administrator password.
- Keep `.env` files out of GitHub.
- Rotate secrets immediately if they are ever exposed.
