const features = [
  {
    number: "01",
    title: "Host a game",
    description: "Choose a quiz, create a room and invite everyone with a game PIN.",
    action: "Host experience",
    tone: "violet"
  },
  {
    number: "02",
    title: "Join a game",
    description: "Enter the six-digit PIN and your nickname. No player account needed.",
    action: "Player experience",
    tone: "coral"
  },
  {
    number: "03",
    title: "Manage quizzes",
    description: "Create question sets, organise your question bank and review games.",
    action: "Admin workspace",
    tone: "mint"
  }
];

function App() {
  return (
    <main className="page-shell">
      <nav className="topbar">
        <a className="brand" href="/" aria-label="Siita home">
          <span className="brand-mark">S</span>
          <span>siita<span className="brand-dot">.</span></span>
        </a>
        <span className="topbar-note">PLAY • THINK • WIN</span>
      </nav>

      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><span className="live-dot" /> THE QUIZ ROOM IS YOURS</div>
          <h1>Big questions.<br /><span>Big energy.</span></h1>
          <p className="hero-description">
            Bring everyone together for fast, friendly competition.
            One room, one PIN, and a whole lot of fun.
          </p>
          <div className="hero-tags">
            <span>✦ Live multiplayer</span>
            <span>◷ Timed challenges</span>
            <span>♛ Live leaderboard</span>
          </div>
        </div>

        <div className="hero-art" aria-label="Illustration of a quiz game score card">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <span className="float-shape shape-star">✦</span>
          <span className="float-shape shape-circle">●</span>
          <span className="float-shape shape-plus">＋</span>
          <div className="score-card">
            <div className="score-card-top">
              <span className="mini-brand">siita.</span>
              <span className="live-pill"><i /> LIVE</span>
            </div>
            <div className="question-count">QUESTION 03 / 10</div>
            <div className="fake-question">Which answer<br />will win it?</div>
            <div className="answer-grid">
              <span className="answer answer-red">▲</span>
              <span className="answer answer-blue">◆</span>
              <span className="answer answer-yellow">●</span>
              <span className="answer answer-green">■</span>
            </div>
            <div className="score-footer"><span>TIME LEFT</span><strong>00:15</strong></div>
          </div>
        </div>
      </section>

      <section className="entry-section">
        <div className="section-heading">
          <div>
            <div className="eyebrow">YOUR NEXT MOVE</div>
            <h2>Choose your way in.</h2>
          </div>
          <p>Every great game starts with a first step.</p>
        </div>
        <div className="feature-grid">
          {features.map((feature) => (
            <article className={`feature-card ${feature.tone}`} key={feature.number}>
              <div className="feature-number">{feature.number}</div>
              <div>
                <h3>{feature.title}</h3>
                <p>{feature.description}</p>
              </div>
              <div className="feature-action">{feature.action}<span>↗</span></div>
            </article>
          ))}
        </div>
      </section>

      <footer className="footer">
        <span>© {new Date().getFullYear()} Siita</span>
        <span>Made for curious minds.</span>
      </footer>
    </main>
  );
}

export default App;
