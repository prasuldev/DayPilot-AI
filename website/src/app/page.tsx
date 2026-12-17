import { ArrowDownRight, ArrowUpRight, Github, Linkedin, Mail, Sparkles, ShieldCheck, BrainCircuit, ScanEye, Building2, Bot, ExternalLink } from "lucide-react";

const projects = [
  {
    number: "01", category: "Enterprise AI · Business automation", title: "DAVE.AI — Jerusalem Bakery",
    summary: "An AI-powered business intelligence platform connecting operational workflows with Odoo ERP to reduce manual work, improve accuracy and support faster decisions.",
    capabilities: ["GRV document verification", "Product & demand intelligence", "Supervisor insights", "HR document and attendance alerts", "Conversational DAVE assistant"],
    stack: "Odoo ERP · Python · AI · Computer Vision · Deep Learning",
    repo: "https://github.com/prasuldev/odoo-bakery-development-AI",
    visual: "bakery", status: "In development"
  },
  {
    number: "02", category: "Personal AI · Productivity", title: "DayPilot AI",
    summary: "A personal productivity platform designed to bring tasks, schedules, email, appointments, alarms and reminders into one intelligent workspace, powered by Dave.",
    capabilities: ["Natural-language assistant", "Daily planning & priorities", "Tasks and reminders", "Connected productivity workflows"],
    stack: "Python · AI assistants · Automation · Web applications",
    repo: "https://github.com/prasuldev/DayPilot-AI",
    visual: "daypilot", status: "In development"
  },
  {
    number: "03", category: "Computer vision · Road safety", title: "AI Road Safety Assistant",
    summary: "A traffic-monitoring prototype that uses deep learning and computer vision to identify potential helmet and seatbelt violations in images, videos and camera feeds.",
    capabilities: ["Helmet & seatbelt detection", "Image and video analysis", "Visual evidence capture", "Violation reporting dashboard"],
    stack: "Python · YOLO · Computer Vision · Deep Learning · Streamlit",
    repo: "https://github.com/prasuldev/ai-road-safety-assistant",
    visual: "roadsafety", status: "Prototype"
  },
  {
    number: "04", category: "Computer vision · Image intelligence", title: "PhotoVision AI",
    summary: "An image-understanding application that generates captions, detects multiple objects and identifies the primary subject using pre-trained vision models.",
    capabilities: ["Image caption generation", "Object detection with bounding boxes", "Primary subject identification", "Confidence scoring", "Local processing"],
    stack: "Python · PyTorch · BLIP · ResNet-18 · SSDLite · Hugging Face",
    repo: "https://github.com/prasuldev/photovision-ai",
    visual: "photovision", status: "Functional prototype"
  }
];

function ProjectVisual({ kind }: { kind: string }) {
  return <div className={`project-visual visual-${kind}`} aria-hidden="true">
    <div className="visual-top"><span /><span /><span /><b>PROJECT PREVIEW</b></div>
    {kind === "bakery" && <div className="visual-dashboard"><div className="visual-side" /><div className="visual-main"><i /><i /><i /><div className="visual-bars"><span /><span /><span /><span /><span /></div></div></div>}
    {kind === "daypilot" && <div className="visual-calendar"><b>YOUR DAY, IN FOCUS</b><div className="visual-time">09:30 <span>Focus session</span></div><div className="visual-time">11:00 <span>Project review</span></div><div className="visual-time">14:00 <span>Plan tomorrow</span></div></div>}
    {kind === "roadsafety" && <div className="visual-road"><div className="road-lane" /><div className="detection-box box-one" /><div className="detection-box box-two" /><span>DETECTION ACTIVE</span></div>}
    {kind === "photovision" && <div className="visual-photo"><div className="photo-shape" /><div className="photo-label">OBJECT DETECTED <strong>92.8%</strong></div></div>}
  </div>;
}

export default function Home() {
  return <>
    <main id="main" tabIndex={-1}>
      <section className="shell portfolio-hero" id="home">
        <div className="hero-copy">
          <p className="eyebrow"><span /> AI ENGINEER · BUILDER · PROBLEM SOLVER</p>
          <h1>Turning ideas<br />into <em>intelligent</em><br />systems.</h1>
          <p className="intro">I’m Prasul — I build practical AI products across intelligent assistants, business automation and computer vision.</p>
          <div className="actions">
            <a className="button primary" href="#projects">Explore my work <ArrowDownRight size={18} /></a>
            <a className="button secondary" href="https://www.linkedin.com/in/prasuldevv-c-p-0aa6ab3b9/" target="_blank" rel="noreferrer">Connect on LinkedIn <ArrowUpRight size={17} /></a>
          </div>
          <div className="hero-meta"><span><i /> Based in the UAE</span><span>Building with AI, Python &amp; vision systems</span></div>
        </div>
        <div className="hero-art" aria-label="Abstract illustration representing artificial intelligence">
          <div className="art-grid" /><div className="orb"><i /><i /><i /><i /><div className="orb-core" /></div>
          <div className="art-label label-one">INTELLIGENCE <b>01</b></div><div className="art-label label-two">VISION <b>02</b></div>
          <div className="art-caption">IDEAS → SYSTEMS → IMPACT</div>
        </div>
        <a className="scroll-link" href="#about"><ArrowDownRight size={15} /> A little about me</a>
      </section>

      <section className="section shell split" id="about">
        <div><p className="eyebrow">01 / About</p><h2>Curiosity, built<br />into real things.</h2></div>
        <div><p className="section-copy">I’m interested in where artificial intelligence meets everyday operations. My work focuses on turning complex problems into useful tools — from automating business processes to building systems that can interpret images, understand context and support better decisions.</p>
          <div className="focus-tags"><span>Applied AI</span><span>Computer Vision</span><span>Automation</span><span>Intelligent Agents</span><span>Python</span></div>
        </div>
      </section>

      <section className="section shell" id="projects">
        <div className="section-heading"><div><p className="eyebrow">02 / Selected work</p><h2>Projects with<br />a purpose.</h2></div><p className="section-copy">A selection of systems and prototypes I’m developing — each built around a practical challenge.</p></div>
        <div className="project-list">
          {projects.map((project) => <article className="project-card" key={project.number}>
            <ProjectVisual kind={project.visual} />
            <div className="project-info">
              <div className="project-kicker"><span>{project.number} / {project.category}</span><span className="status">{project.status}</span></div>
              <h3>{project.title}</h3><p className="project-summary">{project.summary}</p>
              <div className="capability-list">{project.capabilities.map((item) => <span key={item}>{item}</span>)}</div>
              <p className="stack"><b>TECH</b> {project.stack}</p>
              <a className="project-link" href={project.repo} target="_blank" rel="noreferrer">Explore repository <Github size={17} /><ArrowUpRight size={15} /></a>
            </div>
          </article>)}
        </div>
      </section>

      <section className="section shell" id="approach">
        <p className="eyebrow">03 / What I work with</p><h2>From model to<br />meaningful product.</h2>
        <div className="skills-grid">
          <article><BrainCircuit /><h3>Applied AI</h3><p>Intelligent assistants, model integration and practical AI workflows.</p></article>
          <article><ScanEye /><h3>Computer vision</h3><p>Image understanding, object detection and visual analysis pipelines.</p></article>
          <article><Building2 /><h3>Business automation</h3><p>ERP-connected processes, operational insights and workflow improvement.</p></article>
          <article><Bot /><h3>Product thinking</h3><p>Turning technical capabilities into accessible tools people can use.</p></article>
        </div>
      </section>

      <section className="section shell contact-section" id="contact">
        <div className="contact"><p className="eyebrow">04 / Get in touch</p><h2>Have a problem<br />worth solving?</h2><p className="section-copy">I’m always interested in ambitious ideas, meaningful collaborations and practical applications of AI.</p>
          <div className="actions"><a className="button primary" href="https://www.linkedin.com/in/prasuldevv-c-p-0aa6ab3b9/" target="_blank" rel="noreferrer">Let’s connect <Linkedin size={17} /></a><a className="button secondary" href="https://github.com/prasuldev" target="_blank" rel="noreferrer">GitHub profile <Github size={17} /></a></div>
        </div>
      </section>
    </main>
    <footer className="shell footer"><a className="brand" href="#home">PRASUL<span className="brand-accent">.DEV</span></a><span>Designed around ideas. Built with intelligence.</span><a href="#home">Back to top ↑</a></footer>
  </>;
}
