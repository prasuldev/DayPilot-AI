"use client";

import { useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";

const links = [
  ["About", "#about"], ["Projects", "#projects"], ["Approach", "#approach"],
];

export function Brand() {
  return <a href="#home" className="brand" aria-label="Prasul Dev home">
    <span className="brand-mark" aria-hidden="true" />
    <span>PRASUL<span className="brand-accent">.DEV</span></span>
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
        <a href="https://github.com/prasuldev" target="_blank" rel="noreferrer">GitHub <ArrowUpRight size={14} /></a>
        <a className="nav-contact" href="#contact" onClick={() => setOpen(false)}>Contact <ArrowUpRight size={15} /></a>
      </nav>
    </div>
  </header>;
}
