import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const html = await readFile(new URL("../out/index.html", import.meta.url), "utf8");

test("exports all seven navigation destinations and an accessible landmark", () => {
  for (const section of ["home", "about", "innovation", "projects", "products", "dave", "contact"]) {
    assert.match(html, new RegExp(`<section[^>]+id="${section}"`));
    assert.match(html, new RegExp(`href="#${section}"`));
  }

  assert.match(html, /<main[^>]+id="main"/);
  assert.match(html, /href="#main"/);
  assert.match(html, /aria-label="Main navigation"/);
  assert.match(html, /<label for="theme-select">Color theme<\/label>/);

  for (const theme of ["system", "light", "dark"]) {
    assert.match(html, new RegExp(`<option value="${theme}"`));
  }
});

test("exports SEO metadata and crawler files", async () => {
  assert.match(html, /<title>dave\.ai/);
  assert.match(html, /name="description"/);
  assert.match(html, /property="og:title"/);
  assert.match(await readFile("out/robots.txt", "utf8"), /Allow: \//);
  assert.match(await readFile("out/sitemap.xml", "utf8"), /<urlset/);
});

test("exports the project showcase and linked assets", async () => {
  for (const project of [
    "Jerusalem Bakery",
    "DayPilot AI",
    "AI Road Safety Assistant",
    "PhotoVision AI",
  ]) {
    assert.ok(html.includes(project), `Project missing from export: ${project}`);
  }
  for (const [name, src] of [
    ["bakery", "jerusalem-bakery.webp"],
    ["road safety", "ai-road-safety.webp"],
    ["PhotoVision", "photovision-ai.webp"],
  ]) {
    assert.ok(html.includes(src), `Missing image markup for ${name}`);
    const bytes = await readFile(new URL(`../out/${src}`, import.meta.url));
    assert.ok(bytes.length > 1000, `Image asset empty: ${src}`);
  }
  assert.match(html, /github.com\/prasuldev\/photovision-ai/);
  assert.match(html, /linkedin.com\/in\/prasuldevv-c-p-0aa6ab3b9/);
});
