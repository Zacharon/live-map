// Feed text reaches the page in three steps: entities are decoded once, markup is
// reduced to plain text, and the page escapes that text when it renders it.
import assert from "node:assert/strict";
import { normalizeFeedItem, parseFeedItems } from "../src/data/providers/rss-feed.js";
import { applyPublicationPolicy, stripMarkup } from "../src/data/providers/publication-policy.js";
import { normalizeEvent } from "../src/events/event-normalizer.js";
import { toLegacyEvent } from "../src/events/normalized-event.js";
import { renderWatchEventCard } from "../src/ui/watch-workspace.js";
import { renderEventDetailDrawer } from "../src/ui/osint-dashboard-v2/event-detail-drawer.js";

const item = (title, description = "") => parseFeedItems(`<rss><channel><item><title>${title}</title><link>https://example.org/a</link><description>${description}</description></item></channel></rss>`)[0];

// 1. Entities are decoded exactly once (CodeQL js/double-escaping).
assert.equal(item("&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;").title, "&lt;script&gt;alert(1)&lt;/script&gt;");
assert.equal(item("&amp;amp;lt;").title, "&amp;lt;");
assert.equal(item("&amp;quot;x&amp;quot; &amp;#39;y&amp;#39; &amp;apos;z&amp;apos; &amp;gt;").title, "&quot;x&quot; &#39;y&#39; &apos;z&apos; &gt;");
assert.equal(item("AT&amp;T &lt;b&gt; &quot;q&quot; &#39;s&#39; &apos;t&apos;").title, `AT&T <b> "q" 's' 't'`);
assert.equal(item("Q&amp;amp;A").title, "Q&amp;A");
assert.equal(item("<![CDATA[R&amp;D <b>bold</b>]]>").title, "R&D <b>bold</b>");
assert.equal(item("plain &unknown; &#60; text").title, "plain &unknown; &#60; text");

// 2. Markup becomes plain text (CodeQL js/bad-tag-filter).
const cases = [
  ["<p>Hello <b>world</b></p>", "Hello world"],
  ["before<script>alert(1)</script>after", "before after"],
  ["before<script >alert(1)</script >after", "before after"],
  ["before<script type=\"text/javascript\">alert(1)</script foo>after", "before after"],
  ["before<script>alert(1)</script foo=\"bar\">after", "before after"],
  ["before<script>alert(1)</script\t\n bar>after", "before after"],
  ["before<SCRIPT>alert(1)</ScRiPt>after", "before after"],
  ["before<script/src=x>alert(1)</script/>after", "before after"],
  ["a<script>var s = \"</scripts>\"; alert(1)</script>b", "a b"],
  ["a<style>p { color: red }</style>b<STYLE >x</STYLE\n>c", "a b c"],
  ["a<style>p::after { content: \"</b>\" }</style >b", "a b"],
  ["a<!-- <script>alert(1)</script> -->b", "a b"],
  ["a<a title=\"x>y\" href='z>q'>link</a>b", "a link b"],
  ["a<img src=x onerror=alert(1)>b", "a b"],
  ["a<br/>b<hr />c", "a b c"],
  ["<?xml version=\"1.0\"?><!DOCTYPE html>text", "text"],
  ["2 < 3 and 5 > 4", "2 < 3 and 5 > 4"],
  ["a << b <= c <3", "a << b <= c <3"],
  ["a <scriptx>kept</scriptx> b", "a kept b"],
  ["  spaced \n\t out  ", "spaced out"],
  ["", ""],
  // Nested or split tags must not rebuild a tag once the inner one is removed.
  ["<scr<script>x</script>ipt>alert(1)</scr<script>x</script>ipt>", "x ipt>alert(1) x ipt>"],
  ["<<script>x</script>script>alert(1)<</script>/script>", "< script>alert(1)< /script>"],
  ["<sc<b>ript>alert(1)</sc</b>ript>", "ript>alert(1) ript>"],
  // Anything left open is dropped to the end.
  ["safe text <script>alert(1)", "safe text"],
  ["safe text <script src=x", "safe text"],
  ["safe text <style>p{}", "safe text"],
  ["safe text <script>alert(1)</script", "safe text"],
  ["safe text <img src=x onerror=alert(1)", "safe text"],
  ["safe text <a href=\"never closed>more</a>", "safe text"],
  ["safe text <!-- never closed <b>x</b>", "safe text"],
  ["safe text <", "safe text"],
];
for (const [input, expected] of cases) assert.equal(stripMarkup(input), expected, JSON.stringify(input));

// Whatever goes in, the text that comes out cannot open markup, even unescaped.
const opensMarkup = /<[A-Za-z\/!?]/;
const pieces = ["<", ">", "</", "<!--", "-->", "script", "SCRIPT", "style", "/", " ", "\n", "\t", "=", "\"", "'", "a", "<b>", "x=\">\"", "<3", "&lt;", "]]>"];
let seed = 20261207;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let round = 0; round < 5000; round += 1) {
  let input = "";
  for (let length = 1 + Math.floor(random() * 14); length > 0; length -= 1) input += pieces[Math.floor(random() * pieces.length)];
  const output = stripMarkup(input);
  assert.doesNotMatch(output, opensMarkup, `${JSON.stringify(input)} -> ${JSON.stringify(output)}`);
  assert.equal(stripMarkup(output), output, `second pass changed ${JSON.stringify(output)}`);
  assert.doesNotMatch(applyPublicationPolicy(input, { maxDescriptionChars: 7 }), opensMarkup);
}
for (const [input] of cases) assert.doesNotMatch(stripMarkup(input), opensMarkup, JSON.stringify(input));
assert.equal(stripMarkup(null), "null");
assert.equal(stripMarkup(undefined), "");
assert.equal(stripMarkup(42), "42");

// A long input with thousands of unclosed tags finishes quickly (no pattern backtracking).
const started = Date.now();
stripMarkup("<a ".repeat(200000) + "<script".repeat(50000));
stripMarkup("<script>" + "</scrip ".repeat(200000));
assert.ok(Date.now() - started < 2000, "stripMarkup must stay linear on hostile input");

// 3. End to end: a hostile feed item never reaches the page as markup.
const feed = {
  id: "test-feed",
  providerId: "official-rss",
  name: "Test Feed",
  domain: "technology-cyber",
  category: "cyber",
  type: "cyber-advisory",
  sourceTier: "tier-1-primary-official",
  verificationState: "primary-confirmed",
  publicationPolicy: { maxDescriptionChars: 200, allowFullText: false },
};
const hostile = parseFeedItems(`<rss><channel><item>
  <title>&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt; &lt;img src=x onerror=alert(2)&gt;</title>
  <link>https://example.org/a</link>
  <pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate>
  <description>&lt;p&gt;Real text&lt;/p&gt;&lt;script &gt;alert(3)&lt;/script foo&gt;&amp;lt;script&amp;gt;alert(4)&amp;lt;/script&amp;gt;&lt;img src=x onerror=alert(5)</description>
</item></channel></rss>`)[0];
assert.equal(hostile.title, "&lt;script&gt;alert(1)&lt;/script&gt; <img src=x onerror=alert(2)>");
const record = normalizeFeedItem(hostile, feed, new Date("2026-12-07T12:00:00Z"));
assert.ok(record.event, "the hostile item still normalizes to a record");
assert.equal(record.event.description, "Real text &lt;script&gt;alert(4)&lt;/script&gt;");
const event = normalizeEvent(toLegacyEvent(record.event));
assert.equal(event.summary, record.event.description);
for (const html of [renderWatchEventCard(event, { cardMode: "expanded" }), renderEventDetailDrawer(event)]) {
  assert.doesNotMatch(html, /<script|<img|onerror=alert\(\d\)>/i);
  assert.match(html, /&amp;lt;script&amp;gt;alert\(4\)/, "the summary is shown as literal text");
}

console.log("markup-escaping-tests: ok");
