# Siita — Multiplayer Quiz Game

Siita is a browser-based, real-time multiplayer quiz game. A host creates a game and shares a six-digit PIN; players join from their phones or computers and answer timed multiple-choice questions.

## Technology
- Frontend: React + Vite
- Backend: Node.js + Express + Socket.IO
- Database: PostgreSQL
- Deployment target: Vercel (frontend) and Render (backend)

## Project structure
```
siita/
├── client/                 # React application
└── server/                 # Express API and Socket.IO server
```

## Run locally

### 1. Start the backend
```powershell
cd server
npm install
Copy-Item .env.example .env
npm run dev
```
The API health check will be available at http://localhost:5000/api/health.

### 2. Start the frontend in a second terminal
```powershell
cd client
npm install
npm run dev
```
Open the local URL printed by Vite (normally http://localhost:5173).

## Build plan
1. Project foundation and development environment
2. PostgreSQL schema and backend API
3. Real-time game rooms, PINs, timers and scoring
4. Player experience
5. Host experience
6. Admin login, quiz management and bulk question import
7. Testing and deployment

The live question timer and scoring will be controlled by the server, not by players' browsers.
