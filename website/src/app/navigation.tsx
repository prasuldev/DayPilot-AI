"use client";

import { useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";

const links = [
  ["Home", "#home"], ["About", "#about"], ["Expertise", "#innovation"],
  ["Projects", "#projects"], ["DayPilot AI", "#products"], ["Meet Dave", "#dave"],
];

export function Brand() {
  return <a href="#home" className="brand" aria-label="dave.ai home">
    <span className="brand-mark" aria-hidden="true" />
    <span>dave<span className="brand-accent">.ai</span></span>
  </a>;
}

export function Header() {
  const [open, setOpen] = useState(false);

  return <header className="site-header">
    <div className="shell header-inner">
      <Brand />
      <button className="menu-button" type="button" aria-expanded={open} aria-controls="site-nav"
        onClick={() => setOpen(!open)} aria-label={open ? "Close navigation" : "Open navigation"}>
        {open ? <X size={21} /> : <Menu size={21} />}
      </button>
      <nav id="site-nav" aria-label="Main navigation" className={open ? "nav is-open" : "nav"}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            setOpen(false);
            document.querySelector<HTMLButtonElement>(".menu-button")?.focus();
          }
        }}>
        {links.map(([label, href]) => <a key={href} href={href} onClick={() => setOpen(false)}>{label}</a>)}
        <a href="https://daypilot-ai-28fd.onrender.com/dave/">Open Dave</a>
        <a className="nav-contact" href="#contact" onClick={() => setOpen(false)}>Connect <ArrowUpRight size={15} aria-hidden="true" /></a>
      </nav>
      <div className="theme">
        <label htmlFor="theme-select">Color theme</label>
        <select id="theme-select"
          ref={(select) => {
            if (select) select.value = document.documentElement.dataset.theme ?? "system";
          }}
          onChange={(event) => {
            const theme = event.currentTarget.value;
            if (theme === "system") delete document.documentElement.dataset.theme;
            else document.documentElement.dataset.theme = theme;
            try { localStorage.setItem("dave-ai-theme", theme); } catch {}
          }}>
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </div>
    </div>
  </header>;
}
