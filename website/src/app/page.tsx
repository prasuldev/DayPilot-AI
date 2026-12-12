import { ArrowDown, ArrowRight, ArrowUpRight, AudioLines, CalendarDays, Check, CircuitBoard, Layers3, ListTodo, Sparkles } from "lucide-react";
import { Brand } from "./navigation";

const areas = [
  { icon: ListTodo, title: "Planning & priorities", detail: "Explore ways to turn a full task list into a clear plan for the day." },
  { icon: Layers3, title: "Context & decisions", detail: "Bring the information behind a decision together so it’s easier to review." },
  { icon: CircuitBoard, title: "Workflow automation", detail: "Look for repeatable work that software can handle, with room for people to review." },
];

const dayPilotUrl = process.env.NEXT_PUBLIC_DAYPILOT_URL;
const contactEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

export default function Home() {
  return <>
    <main id="main" tabIndex={-1}>
      <section className="shell hero" id="home" aria-labelledby="hero-heading">
        <div className="hero-copy">
          <p className="eyebrow"><span /> Applied AI for everyday work</p>
          <h1 id="hero-heading">Make space<br />for <em>better work.</em></h1>
          <p className="intro">dave.ai explores how AI can help people plan their day, make decisions, and spend less time on repetitive work.</p>
          <div className="actions">
            <a className="button primary" href="#products">Explore DayPilot AI <ArrowUpRight size={18} aria-hidden="true" /></a>
            <a className="button secondary" href="#dave">Meet Dave <ArrowRight size={17} aria-hidden="true" /></a>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-grid" />
          <div className="orb">
            <i /><i /><i /><i />
            <div className="orb-core" />
          </div>
          <div className="art-cross cross-top">+</div>
          <div className="art-cross cross-bottom">+</div>
        </div>
        <a className="scroll-link" href="#about"><ArrowDown size={15} aria-hidden="true" /> About dave.ai</a>
      </section>

      <section className="section shell split" id="about" aria-labelledby="about-heading">
        <div><p className="eyebrow">About dave.ai</p><h2 id="about-heading">AI starts with<br />a real problem.</h2></div>
        <p className="section-copy">Our starting point is the work people already do. Where does it slow down? What gets lost between tools? We use those questions to guide what we explore and where AI might help.</p>
      </section>

      <section className="section shell" id="innovation" aria-labelledby="innovation-heading">
        <p className="eyebrow">AI &amp; Innovation</p>
        <h2 id="innovation-heading">What we’re exploring</h2>
        <div className="cards">
          {areas.map(({ icon: Icon, title, detail }) => <article className="card" key={title}>
            <div className="card-icon"><Icon size={23} aria-hidden="true" /></div>
            <h3>{title}</h3><p>{detail}</p>
          </article>)}
        </div>
      </section>

      <section className="section shell" id="products" aria-labelledby="products-heading">
        <div className="feature">
          <div>
            <p className="eyebrow">Products</p><h2 id="products-heading">DayPilot AI</h2>
            <p className="section-copy">An AI productivity project focused on helping you organize your day, choose what to tackle next, and keep track of what’s done.</p>
            {(dayPilotUrl || contactEmail) &&
              <a className="button primary" href={dayPilotUrl || "#contact"}>{dayPilotUrl ? "Visit DayPilot AI" : "Ask about DayPilot AI"} <ArrowUpRight size={18} aria-hidden="true" /></a>}
          </div>
          <div className="product-preview" aria-label="An illustrative daily plan">
            <div className="preview-title"><CalendarDays size={20} aria-hidden="true" /><strong>Today’s plan</strong></div>
            <ul>
              <li><span className="task-check"><Check size={14} aria-hidden="true" /></span>Review yesterday’s notes</li>
              <li><span className="task-dot" aria-hidden="true" />Prepare for the project review</li>
              <li><span className="task-dot" aria-hidden="true" />Set tomorrow’s priorities</li>
            </ul>
            <small>Illustrative daily plan</small>
          </div>
        </div>
      </section>

      <section className="section shell split" id="dave" aria-labelledby="dave-heading">
        <div><p className="eyebrow">Personal assistant</p><h2 id="dave-heading">Meet Dave</h2><p className="section-copy">Open Dave to organize tasks, schedule reminders and build a daily plan in your DayPilot AI workspace.</p></div>
        <figure className="dave-preview">
          <div className="card-icon"><AudioLines size={25} aria-hidden="true" /></div>
          <blockquote>“Here’s a draft plan for today. Which of these should we protect time for?”</blockquote>
          <figcaption>Example interaction</figcaption>
        </figure>
      </section>

      <section className="section shell" id="contact" aria-labelledby="contact-heading">
        <div className="contact">
          <Sparkles size={25} className="contact-icon" aria-hidden="true" />
          <h2 id="contact-heading">Let’s talk about your work.</h2>
          {contactEmail ?
            <><p className="section-copy">Tell us about a workflow you’d like to improve or ask about DayPilot AI.</p>
            <a className="button primary" href={`mailto:${contactEmail}`}>Email dave.ai <ArrowUpRight size={18} aria-hidden="true" /></a></> :
            <p className="section-copy">Contact details will be posted here when they’re available.</p>}
        </div>
      </section>
    </main>
    <footer className="shell footer"><Brand /><span>AI for the workday</span><a href="#home">Back to top ↑</a></footer>
  </>;
}
