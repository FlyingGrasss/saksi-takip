import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  nextTheme,
  parseTheme,
  THEME_COLOR,
  THEME_COOKIE,
  themeColor,
  themeCookie,
} from "../src/lib/theme.ts";
import { EXPERIMENT_LINKS, isExperimentPath } from "../src/app/experiment/links.ts";

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const css = read("app/globals.css");
const colors = (block) =>
  Object.fromEntries(
    [...block.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex]),
  );
const light = colors(css.slice(css.indexOf("@theme static"), css.indexOf("@custom-variant")));
const dark = colors(css.slice(css.indexOf("@variant dark")));

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

test("only known cookie values pick a theme", () => {
  assert.equal(parseTheme("dark"), "dark");
  assert.equal(parseTheme("light"), "light");
  for (const value of [undefined, "", "system", "DARK", '"><script>']) {
    assert.equal(parseTheme(value), "system");
  }
});

test("the toggle visits every theme and returns to system", () => {
  assert.deepEqual(
    ["system", "light", "dark"].map(nextTheme),
    ["light", "dark", "system"],
  );
});

test("a choice is remembered and system removes the cookie", () => {
  assert.match(themeCookie("dark"), new RegExp(`^${THEME_COOKIE}=dark; path=/; max-age=31536000;`));
  assert.match(themeCookie("system"), /max-age=0;/);
});

test("theme-color follows the choice and matches the surface", () => {
  assert.equal(themeColor("dark"), dark.surface);
  assert.equal(themeColor("light"), light.surface);
  assert.deepEqual(themeColor("system").map((item) => item.color), [
    THEME_COLOR.light,
    THEME_COLOR.dark,
  ]);
});

test("dark redefines every colour token", () => {
  assert.ok(Object.keys(light).length > 25);
  assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort());
});

test("dark is limited to screens, so print stays light", () => {
  const variant = css.slice(css.indexOf("@custom-variant"), css.indexOf(":root {"));
  const queries = variant.match(/@media[^{]+/g);
  assert.equal(queries.length, 2);
  for (const query of queries) assert.match(query, /^@media screen\b/);
});

test("text tokens are readable in both themes", () => {
  const pairs = [
    ...["ink", "muted", "ok", "warn", "danger", "info-link"].flatMap((text) => [
      [text, "canvas"],
      [text, "surface"],
    ]),
    ["muted", "subtle"],
    ["ok", "ok-surface"],
    ["warn", "warn-surface"],
    ["warn-strong", "warn-surface"],
    ["danger", "danger-surface"],
    ["info", "info-surface"],
    ["info-link", "info-surface"],
    ["on-ink", "ink"],
    ["on-ink", "ink-hover"],
    ["on-accent", "accent"],
    ["on-danger", "danger-solid"],
    ["on-danger", "danger-solid-hover"],
  ];
  for (const [name, theme] of Object.entries({ light, dark })) {
    for (const [text, back] of pairs) {
      const ratio = contrast(theme[text], theme[back]);
      assert.ok(ratio >= 4.5, `${name}: ${text} on ${back} is ${ratio.toFixed(2)}`);
    }
  }
});

test("every pot and group colour has a visible dark match", () => {
  const sources = read("lib/pots.ts") + read("app/analysis/page.tsx");
  const used = new Set([...sources.matchAll(/"#([0-9a-f]{6})"/g)].map(([, hex]) => hex));
  const series = Object.fromEntries(
    [...css.matchAll(/--series-([0-9a-f]{6}):\s*(#[0-9a-f]{6});/g)].map(([, from, to]) => [from, to]),
  );
  assert.ok(used.size >= 6);
  for (const hex of used) {
    assert.ok(series[hex], `#${hex} has no --series token`);
    assert.ok(contrast(series[hex], dark.surface) >= 4.5, hex);
  }
  assert.equal(new Set(Object.values(series)).size, Object.keys(series).length);
});

test("Deney is active on the hub and all its pages only", () => {
  assert.equal(EXPERIMENT_LINKS.length, 8);
  for (const { href } of EXPERIMENT_LINKS) assert.ok(isExperimentPath(href), href);
  for (const path of ["/experiment", "/journal/3", "/reports/corrections"]) {
    assert.ok(isExperimentPath(path), path);
  }
  for (const path of ["/", "/pots/1", "/analysis", "/settings-old"]) {
    assert.ok(!isExperimentPath(path), path);
  }
});

test("the navigation keeps six items and Deney is the last", () => {
  const items = [...read("components/nav.tsx").matchAll(/\{ href: "([^"]+)", label:/g)];
  assert.equal(items.length, 6);
  assert.equal(items.at(-1)[1], "/experiment");
});
