import { ArrowDown, ArrowRight, ArrowUpRight, BrainCircuit, CalendarCheck2, Camera, CheckCircle2, GitBranch as Github, BriefcaseBusiness as Linkedin, Mail, Mic2, Sparkles, Workflow } from "lucide-react";
import Image from "next/image";
import { Brand } from "./navigation";
import "./portfolio.css";

const dayPilotUrl = process.env.NEXT_PUBLIC_DAYPILOT_URL || "https://daypilot-ai-28fd.onrender.com/dave/";
const contactEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

const expertise = [
  { icon: BrainCircuit, title: "Applied AI", detail: "Translating real-world challenges into intelligent, practical products." },
  { icon: Camera, title: "Computer vision", detail: "Image understanding, object detection and evidence-led workflows." },
  { icon: Workflow, title: "Intelligent automation", detail: "Connected tools that reduce repetitive work while keeping people in control." },
];

const projects = [
  {
    number: "01", title: "DAVE.AI — Jerusalem Bakery", category: "Enterprise AI · Business intelligence", status: "In development",
    description: "An intelligent operations platform for Jerusalem Bakery, designed to connect with Odoo ERP and help teams make faster, better-informed decisions.",
    features: ["GRV verification", "Product intelligence", "Supervisor insights", "HR intelligence", "Conversational assistant"],
    tech: ["Odoo ERP", "AI agents", "Computer vision", "Business automation"],
    repo: "https://github.com/prasuldev/odoo-bakery-development-AI", repoLabel: "Private GitHub repository",
    image: true, theme: "bakery",
  },
  {
    number: "02", title: "DayPilot AI", category: "Personal AI · Productivity", status: "In development",
    description: "Your life, intelligently managed. DayPilot brings schedules, tasks, reminders and connected applications into one workspace with Dave, a voice-enabled personal assistant.",
    features: ["Daily planning", "Voice assistant", "Tasks & reminders", "Connected tools"],
    tech: ["AI assistance", "Voice interaction", "Productivity", "Automation"],
    repo: "https://github.com/prasuldev/DayPilot-AI", repoLabel: "View GitHub",
    image: false, theme: "daypilot",
  },
  {
    number: "03", title: "AI Road Safety Assistant", category: "Computer vision · Public safety", status: "Prototype",
    description: "A computer-vision prototype exploring helmet and seatbelt violation detection in road footage, with a focus on visual evidence and clearer traffic monitoring workflows.",
    features: ["Helmet detection", "Seatbelt detection", "Evidence capture", "Reporting & analytics"],
    tech: ["Python", "YOLO", "Deep learning", "Streamlit"],
    repo: "https://github.com/prasuldev/ai-road-safety-assistant", repoLabel: "Private GitHub repository",
    image: false, theme: "roadsafety",
  },
  {
    number: "04", title: "PhotoVision AI", category: "Computer vision · Image understanding", status: "Functional prototype",
    description: "An image-analysis application exploring automatic caption generation, object detection and primary-subject identification using locally run AI models.",
    features: ["Image captioning", "Object detection", "Primary subject", "Confidence scoring"],
    tech: ["Python", "PyTorch", "BLIP", "ResNet-18", "Streamlit"],
    repo: "https://github.com/prasuldev/photovision-ai", repoLabel: "View GitHub",
    image: false, theme: "photovision",
  },
];

export default function Home() {
  return (
    <>
      <main id="main" tabIndex={-1}>
        <section className="shell hero portfolio-hero" id="home" aria-labelledby="hero-heading">
          <div className="hero-copy">
            <p className="eyebrow"><span /> AI engineering · Product innovation</p>
            <h1 id="hero-heading">Building AI for <em>the real world.</em></h1>
            <p className="intro">From intelligent business operations to personal productivity and computer vision, exploring technology that turns ambitious ideas into useful systems.</p>
            <div className="actions">
              <a className="button primary" href="#projects">Explore projects <ArrowUpRight size={18} aria-hidden="true" /></a>
              <a className="button secondary" href="#about">Discover the vision <ArrowRight size={17} aria-hidden="true" /></a>
            </div>
            <div className="hero-meta"><span>04 selected projects</span><span className="meta-dot" /><span>AI · Automation · Vision</span></div>
          </div>
          <div className="hero-art portfolio-hero-art" aria-label="Abstract illustration of an AI core" role="img">
            <div className="art-grid" /><div className="orb"><i /><i /><i /><i /><div className="orb-core" /></div>
            <span className="hero-art-label art-label-top">BUILDING WHAT&apos;S NEXT</span>
            <span className="hero-art-label art-label-bottom">DAVE.AI / LAB</span>
            <div className="art-cross cross-top">+</div><div className="art-cross cross-bottom">+</div>
          </div>
          <a className="scroll-link" href="#about"><ArrowDown size={15} aria-hidden="true" /> Scroll to explore</a>
        </section>

        <section className="section shell split" id="about" aria-labelledby="about-heading">
          <div><p className="eyebrow">01 / About</p><h2 id="about-heading">Technology with <em className="accent-type">a purpose.</em></h2></div>
          <div>
            <p className="section-copy">This portfolio brings together applied AI projects in enterprise intelligence, digital assistants, computer vision and automation. Each project begins with a real problem and explores how technology can help people work more confidently and efficiently.</p>
            <div className="social-inline">
              <a href="https://github.com/prasuldev" target="_blank" rel="noopener noreferrer"><Code2 size={17} aria-hidden="true" /> GitHub <ArrowUpRight size={14} aria-hidden="true" /></a>
              <a href="https://www.linkedin.com/in/prasuldevv-c-p-0aa6ab3b9/" target="_blank" rel="noopener noreferrer"><BriefcaseBusiness size={17} aria-hidden="true" /> LinkedIn <ArrowUpRight size={14} aria-hidden="true" /></a>
            </div>
          </div>
        </section>

        <section className="section shell" id="innovation" aria-labelledby="innovation-heading">
          <p className="eyebrow">02 / Expertise</p>
          <div className="section-topline"><h2 id="innovation-heading">Fields of focus</h2><p>Building at the intersection of intelligence, software and everyday impact.</p></div>
          <div className="cards">
            {expertise.map(({ icon: Icon, title, detail }) => <article className="card expertise-card" key={title}>
              <div className="card-icon"><Icon size={23} aria-hidden="true" /></div><h3>{title}</h3><p>{detail}</p>
            </article>)}
          </div>
        </section>

        <section className="section shell projects-section" id="projects" aria-labelledby="projects-heading">
          <p className="eyebrow">03 / Selected work</p>
          <div className="section-topline"><h2 id="projects-heading">Projects &amp; experiments<span className="project-count">/ 04</span></h2><p>Selected AI products, prototypes and ongoing research.</p></div>
          <div className="project-list">
            {projects.map((project) => <article className="project-card" key={project.number}>
              <div className={`project-media ${project.theme}`}>
                {project.image ? (
                  <div className="bakery-image-frame">
                    <Image unoptimized width={1280} height={720} src="/jerusalem-bakery.webp" alt="Jerusalem Bakery Odoo application launcher with DAVE.AI icon and assistant illustration" loading="lazy" />
                    <span className="visual-caption">Jerusalem Bakery · Interface screenshot</span>
                  </div>
                ) : project.theme === "daypilot" ? (
                  <div className="visual-daypilot" aria-label="Illustration of a DayPilot planning workspace">
                    <div className="visual-window-head"><span className="visual-mark">D</span><span>DayPilot AI</span><span className="window-dots">● ● ●</span></div>
                    <div className="visual-window-body"><span className="visual-greeting">Your day, simplified.</span><span className="visual-window-date">TODAY&apos;S FOCUS</span>
                      <div className="visual-task"><CheckCircle2 size={16} /> Priorities &amp; planning</div><div className="visual-task"><CalendarCheck2 size={16} /> Calendar &amp; reminders</div><div className="visual-task"><Mic2 size={16} /> Talk to Dave</div>
                    </div><span className="visual-caption">Concept illustration · Not a live screenshot</span>
                  </div>
                ) : project.theme === "roadsafety" ? (
                  <div className="screenshot-frame">
                    <Image unoptimized width={1280} height={720} src="/ai-road-safety.webp" alt="AI Road Safety Assistant project visual showing computer vision detecting a motorcycle helmet and car seatbelt on a Dubai road" loading="lazy" />
                    <span className="visual-caption">AI Road Safety Assistant · Project visual</span>
                  </div>
                ) : (
                  <div className="screenshot-frame">
                    <Image unoptimized width={1280} height={720} src="/photovision-ai.webp" alt="PhotoVision AI project visual showing object detection, image captions and subject identification on a desktop interface" loading="lazy" />
                    <span className="visual-caption">PhotoVision AI · Project visual</span>
                  </div>
                )}
              </div>
              <div className="project-content">
                <div className="project-overline"><span>{project.number} / {project.category}</span><span className="project-status">{project.status}</span></div>
                <h3>{project.title}</h3><p className="project-description">{project.description}</p>
                <div className="project-features">{project.features.map((feature) => <span key={feature}>{feature}</span>)}</div>
                <p className="project-tech">{project.tech.join(" · ")}</p>
                <a className="project-link" href={project.repo} target="_blank" rel="noopener noreferrer">{project.repoLabel} <ArrowUpRight size={17} aria-hidden="true" /></a>
              </div>
            </article>)}
          </div>
        </section>

        <section className="section shell" id="products" aria-labelledby="products-heading">
          <div className="feature portfolio-feature">
            <div>
              <p className="eyebrow">04 / Featured product</p><h2 id="products-heading">DayPilot AI</h2>
              <p className="section-copy">Your life, intelligently managed. DayPilot is being developed as an integrated productivity workspace, with Dave designed to help you manage plans, schedules and everyday tasks through more natural interactions.</p>
              <a className="button primary" href={dayPilotUrl} target="_blank" rel="noopener noreferrer">Explore DayPilot <ArrowUpRight size={18} aria-hidden="true" /></a>
            </div>
            <div className="product-preview" aria-label="Illustrative daily plan">
              <div className="preview-title"><CalendarCheck2 size={20} aria-hidden="true" /><strong>Today&apos;s plan</strong></div>
              <ul><li><CheckCircle2 size={15} aria-hidden="true" /> Review priorities</li><li><CheckCircle2 size={15} aria-hidden="true" /> Prepare project notes</li><li><Mic2 size={15} aria-hidden="true" /> Plan with Dave</li></ul>
              <small>Illustrative preview · Functionality may vary</small>
            </div>
          </div>
        </section>

        <section className="section shell split dave-section" id="dave" aria-labelledby="dave-heading">
          <div><p className="eyebrow">05 / Voice intelligence</p><h2 id="dave-heading">Meet Dave.</h2><p className="section-copy">A conversational assistant concept for planning, answering questions and accessing connected information. Built around making technology feel more natural and useful.</p><a className="text-link" href={dayPilotUrl} target="_blank" rel="noopener noreferrer">Visit Dave <ArrowUpRight size={17} aria-hidden="true" /></a></div>
          <div className="dave-concept"><div className="dave-symbol"><Sparkles size={54} strokeWidth={1.3}/></div><p>Less effort.<br /><strong>More clarity.</strong></p><span>THE PERSONAL AI VISION</span></div>
        </section>

        <section className="section shell" id="contact" aria-labelledby="contact-heading">
          <div className="contact portfolio-contact"><p className="eyebrow">06 / Connect</p><h2 id="contact-heading">Let&apos;s build<br /><em className="accent-type">what&apos;s next.</em></h2><p className="section-copy">Interested in AI engineering, automation or building something useful? Explore the work or connect professionally.</p>
            <div className="actions contact-actions">
              <a className="button primary" href="https://www.linkedin.com/in/prasuldevv-c-p-0aa6ab3b9/" target="_blank" rel="noopener noreferrer"><BriefcaseBusiness size={18} aria-hidden="true" /> Connect on LinkedIn <ArrowUpRight size={17} aria-hidden="true"/></a>
              <a className="button secondary" href="https://github.com/prasuldev" target="_blank" rel="noopener noreferrer"><Code2 size={18} aria-hidden="true" /> GitHub projects <ArrowUpRight size={17} aria-hidden="true" /></a>
              {contactEmail && <a className="button secondary" href={`mailto:${contactEmail}`}><Mail size={18} aria-hidden="true" /> Email <ArrowUpRight size={17} aria-hidden="true" /></a>}
            </div>
          </div>
        </section>
      </main>
      <footer className="shell footer"><Brand /><span>Applied AI · Built with purpose</span><a href="#home">Back to top ↑</a></footer>
    </>
  );
}
