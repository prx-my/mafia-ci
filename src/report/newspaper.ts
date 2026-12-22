/**
 * The web Gazette as a printed broadsheet (docs/design/gazette-newspaper): the paper, the type and
 * the words shared by page A1 (gazette-page.ts) and the case pages A2, A3, … (case-page.ts). Every
 * sentence here is built from the night's facts; the model's prose only replaces the case words
 * when it passed its checks (`caseProseOf`).
 */
import { cardStatus, frontDate, leakSentences } from "../notify/cards.js";
import { verdictCopy } from "./copy.js";
import { isProven, parseResult, proofOf, repoName } from "./gazette-page.js";
import { caseProseOf, type GazetteCase, type GazetteProse } from "./gazette.js";

// ---------------------------------------------------------------- fonts

/**
 * The four OFL families as Latin woff2 subsets, shipped in `assets/report/fonts/` with their licences
 * and copied to each night's `assets/fonts/`. No font is fetched at runtime.
 */
export const REPORT_FONTS = [
  { family: "Chomsky", file: "Chomsky.woff2", style: "normal", weight: "400", licence: "Chomsky-OFL.txt" },
  { family: "Newsreader", file: "Newsreader.woff2", style: "normal", weight: "200 800", licence: "Newsreader-OFL.txt" },
  { family: "Newsreader", file: "Newsreader-Italic.woff2", style: "italic", weight: "200 800", licence: "Newsreader-OFL.txt" },
  { family: "Source Serif 4", file: "SourceSerif4.woff2", style: "normal", weight: "200 900", licence: "SourceSerif4-OFL.txt" },
  { family: "Source Serif 4", file: "SourceSerif4-Italic.woff2", style: "italic", weight: "200 900", licence: "SourceSerif4-OFL.txt" },
  { family: "Courier Prime", file: "CourierPrime-Regular.woff2", style: "normal", weight: "400", licence: "CourierPrime-OFL.txt" },
] as const;

/** The licence files that ship beside the fonts. */
export const FONT_LICENCES = [...new Set(REPORT_FONTS.map((f) => f.licence))];

/** `@font-face` rules for the bundled fonts; `prefix` ends in `fonts/`. */
export function fontFaces(prefix: string): string {
  return REPORT_FONTS.map(
    (f) => `@font-face{font-family:"${f.family}";font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url("${prefix}${f.file}") format("woff2")}`,
  ).join("\n");
}

// ---------------------------------------------------------------- paper

/** The SVG filter that ripples the crease layer (the type stays sharp). */
export const CREASE_FILTER = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><filter id="crease" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".009 .012" numOctaves="3" seed="14" result="ripple"/><feDisplacementMap in="SourceGraphic" in2="ripple" scale="16" xChannelSelector="R" yChannelSelector="G"/></filter></defs></svg>`;

const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='270' height='270'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.75 .86' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix values='1.6 0 0 0 -.4 1.6 0 0 0 -.4 1.6 0 0 0 -.4 0 0 0 0 .105'/%3E%3C/filter%3E%3Cpath filter='url(%23n)' d='M0 0H270V270H0Z'/%3E%3C/svg%3E\")";
const RELIEF =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='720' height='810' viewBox='0 0 720 810' preserveAspectRatio='none'%3E%3Cfilter id='r' color-interpolation-filters='sRGB'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.012 .009' numOctaves='4' seed='26' stitchTiles='stitch'/%3E%3CfeDiffuseLighting surfaceScale='19' diffuseConstant='1.3' lighting-color='white'%3E%3CfeDistantLight azimuth='234' elevation='38'/%3E%3C/feDiffuseLighting%3E%3C/filter%3E%3Cpath opacity='.064' filter='url(%23r)' d='M0 0H720V810H0Z'/%3E%3C/svg%3E\")";

/** The broadsheet's stylesheet (the approved mockup's), its fonts under `fontPrefix`. */
export function paperStyle(fontPrefix: string): string {
  return `
${fontFaces(fontPrefix)}
:root{--ink:#191812;--blue:#123889;--line:1px solid #514b40;--box:1.3px solid #27251e;--body:"Source Serif 4",Georgia,serif;--display:Newsreader,Georgia,serif;--mono:"Courier Prime",Courier,monospace;--gap:clamp(18px,2vw,27px)}
*{box-sizing:border-box}
html{color:var(--ink);background:#c6c5c0;scroll-padding-top:12px}
body{margin:0;padding:24px 0 42px;font:400 17px/1.34 var(--body);font-variant-numeric:lining-nums}
h1,h2,h3,h4,p,dl,dd,ol,figure,pre{margin:0}
a,summary{color:var(--blue);text-decoration:underline;text-decoration-thickness:.05em;text-underline-offset:.16em}
a:hover,summary:hover{color:var(--ink)}
:focus-visible{outline:2px solid var(--blue);outline-offset:4px}
.sheet{position:relative;isolation:isolate;container-type:inline-size;margin:auto;width:min(96%,1160px);padding:clamp(17px,2.3vw,31px) clamp(23px,3.25vw,43px) clamp(26px,3.1vw,40px);background:radial-gradient(ellipse at 4% 100%,#ac713618,transparent 29%),radial-gradient(ellipse at 87% 0%,#fffef5b8,transparent 46%),linear-gradient(116deg,#bca68022,transparent 21%,#ffffff22 40%,#aa905112 76%,transparent),#f8f5ec;box-shadow:inset 0 0 5px #75451b33,inset 0 0 48px #ad79421c,0 1px 2px #211c165c,2px 8px 25px #28272523}
.sheet:before,.sheet:after{content:"";position:absolute;inset:0;pointer-events:none}
.sheet:before{z-index:-1;filter:url(#crease);opacity:.84;background:linear-gradient(89.45deg,transparent 40%,#7f64370b 47.8%,#70563c15 49.65%,#67513c24 49.93%,#fffefa91 50.18%,#ffffff43 50.92%,transparent 56%),linear-gradient(179.25deg,transparent 43%,#a78d640b 47.7%,#87683c1c 49.6%,#fffeefba 49.92%,transparent 51.7%),linear-gradient(133deg,transparent 16%,#8c72430e 18.8%,#fff9 19.05%,transparent 20.2%) top left/52% 67% no-repeat,linear-gradient(148deg,transparent 70%,#79684c11 72.7%,#fff8 73.1%,transparent 74.3%) bottom right/69% 49% no-repeat}
.sheet.case:before{transform:scaleX(-1)}
.sheet:after{z-index:2;mix-blend-mode:multiply;background-size:270px 270px,100% 100%;background-image:${GRAIN},${RELIEF}}
h2,h3,h4{font:720 32px/1.04 var(--display);letter-spacing:-.008em;text-wrap:balance}
h1,h2,h3,.smallplate{text-shadow:.25px .32px .48px #19130959,-.2px .1px .8px #1f191130}
h2{font-variation-settings:"opsz" 45;font-weight:720;word-spacing:.018em;color:#12120f}
@supports (background-clip:text){h2{background:linear-gradient(107deg,#100f0d,#29261f 19%,#12110e 35%,#100f0c 55%,#24211b 79%,#11100e);background-clip:text;-webkit-background-clip:text;color:transparent}}
h1,.smallplate{font:400 9.55cqw/1.06 Chomsky,serif;text-align:center;white-space:nowrap;color:#15140f}
h1{margin:0 auto 1.25cqw}
.edition,.folio{display:flex;align-items:center;justify-content:center;gap:1.25em;border-top:var(--box);border-bottom:4px double var(--ink);padding:6px 0;font-size:clamp(15px,1.68cqw,18px);line-height:1.22}
.edition span,.edition time{white-space:nowrap}
.edition i{font-style:normal}
.headline{text-align:center;margin:clamp(24px,3cqw,34px) 0 clamp(20px,2.3cqw,26px)}
.headline h2{font-size:5.8cqw;line-height:1}
.deck{font:460 italic clamp(21px,2.5cqw,27px)/1.13 var(--display);margin:8px auto 0;text-wrap:balance}
.lead{display:grid;grid-template-columns:1fr 1fr;gap:var(--gap);align-items:start}
.byline{font-size:16px;font-weight:680;margin-bottom:12px}
.exhibit{margin-top:clamp(16px,1.9cqw,22px);padding:10px 14px 11px;border:1px solid var(--ink);break-inside:avoid}
.exhibit p{font-size:15px;line-height:1.3;margin:0 0 6px}
.exhibit ul{list-style:none;margin:0;padding:0;font:400 clamp(14.5px,1.5cqw,16px)/1.4 var(--mono)}
.exhibit li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 1.5ch;padding:1px 0}
.exhibit b{font-weight:400;white-space:nowrap}
.copy{columns:2;column-gap:calc(var(--gap) * 1.08);column-rule:var(--line);font-size:clamp(16px,1.61cqw,17.8px);line-height:1.29;text-align:justify;hyphens:auto;-webkit-hyphens:auto;hyphenate-limit-chars:6 3 3;text-wrap:pretty}
.copy p+p{text-indent:1.15em}
.copy p:first-child:first-letter{float:left;font:680 4.2em/.79 var(--display);padding:.095em .06em 0 0;color:var(--blue)}
.photo,.cat{isolation:isolate;position:relative;background:#f8f5ec;mix-blend-mode:multiply}
.photo img,.cat img{display:block;width:100%;height:auto;filter:grayscale(1) contrast(1.15) brightness(1.05);mix-blend-mode:multiply}
figcaption{font:400 15px/1.24 var(--display);margin-top:8px}
.blotter{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:2.15cqw;border:var(--box);margin-top:clamp(21px,2.5cqw,30px);padding:1.7cqw 2cqw}
.blotter header{display:flex;align-items:center;gap:1.5cqw}
.cat{width:clamp(62px,7.1cqw,80px);border-radius:50%;overflow:hidden;flex:none}
.blotter h3,.facts h3{font-size:clamp(28px,3.35cqw,36px);font-style:italic}
.blotter header p{font-size:15px}
.notice{border-left:var(--line);padding-left:2cqw;font-size:clamp(16px,1.67cqw,18px)}
.notice p{text-wrap:pretty}
.notice .entry+.entry{border-top:var(--line);margin-top:10px;padding-top:10px}
.jump{display:block;text-align:right;margin-top:5px;font-style:italic;font-weight:600}
.score{margin-top:clamp(18px,2cqw,24px);border:var(--box);padding:clamp(12px,1.5cqw,18px);max-width:560px}
.score h3{font-size:clamp(24px,2.6cqw,29px);font-style:italic;margin-bottom:6px}
.bottom{margin-top:clamp(18px,2cqw,24px);font-size:15px;text-align:center}
.folio{justify-content:space-between;border-top:0;padding:0 0 13px}
.folio span{flex:1}
.folio span:last-child{text-align:right}
.smallplate{font-size:5cqw}
.case-title{text-align:center;margin:28px 0 25px}
.case-title h2{font-size:5.55cqw}
.case-title .deck{margin-top:5px}
.continued{font-size:16px;margin-top:10px;text-wrap:balance}
.record{display:grid;grid-template-columns:minmax(0,1.83fr) minmax(0,1fr);gap:var(--gap)}
.record>div{border-right:var(--line);padding-right:var(--gap)}
.people{display:grid;grid-template-columns:1fr 1fr;border:var(--box);margin-bottom:26px}
.people section{padding:clamp(12px,1.55cqw,18px);min-width:0}
.people section+section{border-left:var(--box)}
.people h3{font-size:clamp(25px,2.7cqw,30px)}
sup{font:500 .52em var(--body);vertical-align:super}
sup a{text-decoration:none}
.alias{display:block;font-weight:620;font-style:italic;margin:5px 0}
.people p,.facts p,.evidence p,.repair p,.story p{font-size:clamp(16px,1.62cqw,17.5px);text-wrap:pretty}
.role{font-style:italic;margin:4px 0 8px}
table{border-collapse:collapse;width:100%;margin:6px 0 13px;font-size:clamp(16px,1.68cqw,18px);line-height:1.17;font-variant-numeric:tabular-nums}
th{text-align:left;font-weight:400;padding:7px 12px 7px 0;text-wrap:pretty}
td{white-space:nowrap;text-align:right;font-weight:680;color:var(--blue)}
td.fail{color:var(--ink)}
td i{font-style:normal;margin-right:.38em}
.facts{margin-top:20px;border:var(--box);padding:clamp(14px,1.7cqw,20px)}
.facts h3{font-size:29px}
.facts h4{font-size:clamp(28px,3.2cqw,35px);color:var(--blue);margin:10px 0 6px}
summary{cursor:pointer;font-style:italic;font-weight:550;font-size:17px}
details,ol{margin-top:10px}
ol{font-size:16px;padding-left:22px}
li{padding:3px 0}
.repair,.story{margin:28px 0 25px}
.repair p,.story p{margin:6px 0 14px}
code,pre{font:400 .95em/1.25 var(--mono);word-break:normal;overflow-wrap:normal;hyphens:none}
pre{font-size:clamp(15px,1.65cqw,18px);padding:15px 20px;overflow:auto;background:#fffdf68c;box-shadow:0 1px 3px #3a2d172c,inset 0 0 20px #95743f0b}
.repair pre{white-space:normal;padding-inline:0;--inset:20px;--hang:3ch}
.repair pre>span{display:block;white-space:pre-wrap;overflow-wrap:anywhere;min-height:1.25em;padding-inline:calc(var(--inset) + var(--hang)) var(--inset);text-indent:calc(-1 * var(--hang))}
.repair .add{color:#2e6b3c;background:rgba(46,107,60,.2);box-shadow:inset 3px 0 0 #2e6b3c}
.repair .del{color:#a3302a;background:rgba(163,48,42,.18);box-shadow:inset 3px 0 0 #a3302a}
.full{font-size:15px;margin-top:10px}
.names{font-size:15px}
.names dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px 15px;margin:10px 0}
.names dt{font-weight:600}
.names dd{user-select:all;font-size:14.3px}
.names p{font-style:italic}
.short{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:var(--gap);align-items:start}
@container(max-width:960px){
 .lead{grid-template-columns:1.16fr 1fr}
 .record{grid-template-columns:minmax(0,1.65fr) minmax(0,1fr)}
 .blotter header{display:block;text-align:center}
 .cat{margin:0 auto 10px}
 .people code{font-size:14.5px}
}
@container(max-width:825px){
 .lead,.short{grid-template-columns:1fr}
 .lead figure{grid-row:1}
 .lead .photo img{aspect-ratio:2.22;object-fit:cover;object-position:50% 52%}
 .copy{font-size:17px}
 .record{grid-template-columns:minmax(0,1fr)}
 .record>div{border:none;padding:0}
 aside{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
 .facts{margin-top:0}
 .folio{font-size:14px;gap:8px}
 .edition{gap:.8em}
 .blotter{padding:16px}
 .names dl{display:block}
 .names dt{margin-top:10px}
}
@media(max-width:720px){
 body{padding:0 0 12px}
 .sheet{width:100%;padding:21px clamp(15px,4.2vw,23px) 25px}
 .lead,.record,.short,.people,.blotter,aside{display:block}
 .record>div{border:none;padding:0}
 aside .facts{margin-top:17px}
}
@container(max-width:600px){
 h1{font-size:11.1cqw;margin:0 0 11px}
 .edition{font-size:clamp(13px,4.07cqw,16px);gap:1px 7px;flex-wrap:wrap}
 .edition i:nth-child(4){flex-basis:100%;font-size:0}
 .headline h2{font-size:9.9cqw;line-height:1.01}
 .deck{font-size:clamp(19px,5.6cqw,23px)}
 .lead .photo img{aspect-ratio:auto}
 .lead figure{margin-bottom:17px}
 .copy{columns:1;line-height:1.36;font-size:17.5px}
 .byline{margin-bottom:9px}
 .blotter header{display:flex;text-align:left;gap:13px;margin-bottom:13px}
 .blotter h3{font-size:29px}
 .blotter header p{font-size:14px}
 .cat{margin:0;width:56px}
 .notice{border:0;padding:0}
 .jump{margin-top:10px}
 .folio{flex-wrap:wrap;gap:8px 6px;padding-bottom:7px;font-size:clamp(13px,3.8cqw,15px)}
 .folio span{flex:auto}
 .folio span:last-child{flex:0 0 auto}
 .folio span:last-child b{display:none}
 .smallplate{order:-1;width:100%;font-size:8.4cqw}
 .case-title{margin:22px 0}
 .case-title h2{font-size:9.6cqw}
 .continued{font-size:15px}
 .people section{padding:16px}
 .people section+section{border-left:0;border-top:var(--box)}
 .people{margin-bottom:22px}
 .facts{margin-top:17px}
 .names code{font-size:14px}
 .repair{margin:24px 0}
}
@media(max-width:480px){
 .copy,.people p,.facts p,.evidence p,.repair p,.story p,.notice p{text-align:left;hyphens:auto;-webkit-hyphens:auto}
}
@media print{
 @page{size:A3 portrait;margin:8mm}
 html,body{background:white;padding:0}
 .sheet{width:100%;margin:0;box-shadow:none;print-color-adjust:exact;-webkit-print-color-adjust:exact;padding:6mm}
 details:not([open]){display:none}
 .front-notes details:not([open]){display:block}
}
@media(forced-colors:active){h2{color:CanvasText;background:none}.sheet:after,.sheet:before{display:none}}
:focus:not(:focus-visible){outline:none}
summary{width:fit-content;max-width:100%}
.editor{padding:12px 0 11px;text-align:center;font-size:clamp(16px,1.76cqw,19px);line-height:1.35;text-wrap:balance;border-bottom:var(--line)}
.editor strong{font:730 italic 1.16em/1.16 var(--display);margin-right:.22em}
.editor a{text-decoration-thickness:1px}
.front-notes{display:grid;grid-template-columns:1.63fr 1fr;gap:var(--gap);margin-top:clamp(21px,2.5cqw,30px)}
.front-notes .blotter,.corrections{display:block;margin:0;padding:clamp(15px,1.9cqw,21px);border:var(--box)}
.front-notes .blotter header{display:flex;gap:14px;text-align:left;margin-bottom:11px}
.front-notes .cat{width:55px;margin:0}
.front-notes .notice{padding:0;border:0}
.front-notes .notice,.corrections{font-size:clamp(16px,1.6cqw,17.5px)}
.blotter h3,.corrections h3{font:700 italic clamp(28px,3cqw,33px)/1.04 var(--display)}
.corrections{align-self:start}
.corrections h3{margin:0 0 12px}
.corrections p+p{margin-top:.6em}
.corrections p{break-inside:avoid;text-wrap:pretty}
.tally{margin-top:16px;padding-top:12px;border-top:var(--line);font-size:clamp(16px,1.6cqw,17.5px)}
.tally h4{font:700 italic 1.3em/1.1 var(--display);margin:0 0 6px}
.tally summary,.corrections summary{cursor:pointer;padding:4px 0}
.tally summary b{display:inline-block;min-width:1.7em;font-variant-numeric:tabular-nums}
.tally details p{margin:2px 0 10px;text-align:left}
.corrections details{margin-top:10px}
.record{display:flow-root}
.record>div{padding:0;border:none}
.record>aside{float:right;width:37%;margin:0 0 16px var(--gap);padding-left:var(--gap);border-left:var(--line)}
.record .evidence>:not(table),.record .nightlog>*,.record .repair>:is(h3,p){display:flow-root}
.record .repair pre{overflow:visible;background:none;box-shadow:none;padding-block:0}
.record .repair pre>span{display:flow-root;background-color:#fffdf68c}
.record .repair pre>span:first-child{padding-top:12px}
.record .repair pre>span:last-child{padding-bottom:12px}
.record .repair pre>.add{background:linear-gradient(rgba(46,107,60,.2),rgba(46,107,60,.2)) #fffdf68c}
.record .repair pre>.del{background:linear-gradient(rgba(163,48,42,.18),rgba(163,48,42,.18)) #fffdf68c}
.record .evidence>table{width:auto}
.facts ol{list-style:none;padding:0;line-height:1.28}
.facts li{padding:4px 0 4px 1.32em;position:relative;text-wrap:pretty}
.facts li:before{content:"✓";position:absolute;left:0;color:var(--blue)}
.facts li.fail:before{content:"✕";color:var(--ink)}
.nightlog{margin-top:23px}
.nightlog .plain{container-type:inline-size}
.nightlog li span{text-wrap:pretty}
.nightlog h3{font-size:28px;font-style:italic}
.nightlog ol{margin:8px 0 0;list-style:none;padding:0;font-size:16px}
.nightlog li{display:grid;grid-template-columns:5.1ch 1em 1fr;align-items:baseline;break-inside:avoid}
.nightlog time{font-variant-numeric:tabular-nums;font-weight:630}
.nightlog li i{font-style:normal;text-align:center}
@container(min-width:850px){
 .nightlog ol{column-count:2;column-gap:calc(var(--gap) * 1.4);column-rule:var(--line)}
}
.record .repair{margin:25px 0 0}
.record .repair h3{line-height:1.1}
.repair .clip{--inset:16px;font-size:clamp(14px,1.51cqw,16.5px)}
.names{margin-top:24px;clear:both}
@container(max-width:825px){
 .front-notes{grid-template-columns:1fr}
 .record{display:flex;flex-direction:column}
 .record>aside{float:none;width:auto;padding:0;margin:22px 0 0;border-left:0;order:1;display:block}
 .record>.investigation,.record>.nightlog{order:0}
 .record>.repair{order:2}
}
@container(max-width:600px){
 .sheet .lead figure{margin:18px 0 0}
 .editor{padding:12px 2px}
 .editor strong{display:block;margin:0 0 5px;font-size:21px}
 .editor .scope{display:block}
 .repair pre,.repair .clip{--inset:8px;--hang:2ch}
 .repair .clip{font-size:clamp(13px,3.85cqw,16px);line-height:1.4}
 .nightlog li{padding:5px 0}
 .front-notes .blotter header{gap:12px}
 .names dd{margin-bottom:10px}
}
@media(max-width:720px){
 .lead figure{margin-top:17px}
}
`;
}

// ---------------------------------------------------------------- numbers and names

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** A count in words up to twelve, else in digits. */
export const numberWord = (n: number) => (Number.isInteger(n) && n >= 0 && n < WORDS.length ? (WORDS[n] as string) : String(n));
/** "one file", "3 cases": `n` in words with its noun. */
export const counted = (n: number, singular: string, plural = `${singular}s`) => `${numberWord(n)} ${n === 1 ? singular : plural}`;
export const capitalise = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** `text` as one sentence: capitalised, ending in exactly one full stop (a linear scan, no regex). */
export function asSentence(text: string): string {
  let end = text.length;
  while (end > 0 && ".!?".includes(text.charAt(end - 1))) end--;
  return `${capitalise(text.slice(0, end))}.`;
}
export const joinAnd = (parts: readonly string[]) =>
  parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) as string}`;

/** "Cookiecutter": the repository's name, capitalised, else the case id. */
export function repoTitle(c: Pick<GazetteCase, "repo" | "caseId">): string {
  const name = repoName(c.repo)?.split("/")[1] ?? (c.caseId || "This project");
  return capitalise(name);
}

/** "Cookiecutter’s". */
export const possessive = (name: string) => `${name}’s`;

const wordsOf = (text: string) => text.split(/[_\s.-]+/).filter(Boolean);

/**
 * Plain names of tests shown together, like the chat cards' short names: the file's words without
 * `test_` ("subdirectories", "existing cookiecutter"), the leading words every file shares dropped;
 * the function's words when two of the tests share a file.
 */
export function plainNames(ids: readonly string[]): string[] {
  const parts = ids.map((id) => {
    const [path = id, ...rest] = id.split("::");
    const stem = (path.split("/").at(-1) ?? path).replace(/\.py$/, "").replace(/^test_?/i, "");
    const last = rest.at(-1) ?? "";
    const func = (last.includes("[") ? last.slice(0, last.indexOf("[")) : last).replace(/^test_?/i, "");
    return { stem, func };
  });
  const words = parts.map((p) => (parts.filter((o) => o.stem === p.stem).length > 1 && p.func ? wordsOf(p.func) : wordsOf(p.stem)));
  const byStem = words.filter((_, i) => parts.filter((o) => o.stem === parts[i]?.stem).length === 1);
  if (byStem.length > 1) {
    let common = 0;
    const shortest = Math.min(...byStem.map((w) => w.length));
    while (common < shortest - 1 && byStem.every((w) => w[common]?.toLowerCase() === byStem[0]?.[common]?.toLowerCase())) common++;
    if (common > 0) for (const w of byStem) w.splice(0, common);
  }
  return words.map((w, i) => (w.length ? w.join(" ") : parts[i]?.stem || "unnamed").toLowerCase());
}

/** Every test a case names (culprits, the victim, then accomplices) with its plain name. */
export function caseNames(c: GazetteCase): Map<string, string> {
  const primary = [...new Set([...c.culprits, ...(c.victim ? [c.victim] : [])])];
  const map = new Map(primary.map((id, i) => [id, plainNames(primary)[i] as string]));
  const all = [...new Set([...primary, ...c.accomplices])];
  const names = plainNames(all);
  all.forEach((id, i) => {
    if (!map.has(id)) map.set(id, names[i] as string);
  });
  return map;
}

/** "The subdirectories test" (one) or "The subdirectories and typo tests" (several). */
export function theTests(names: readonly string[]): string {
  return `The ${joinAnd(names)} ${names.length === 1 ? "test" : "tests"}`;
}

// ---------------------------------------------------------------- status sentences

const isRejected = (c: GazetteCase) => c.verdict.startsWith("repair-rejected");
const isStopped = (c: GazetteCase) => c.verdict === "failed" || c.verdict === "open";

/** Whether the case's fix was accepted (approved by SonarQube, or ready for review). */
export function fixAccepted(c: GazetteCase): boolean {
  const kind = cardStatus(c).kind;
  return kind === "approved" || kind === "ready";
}

/**
 * The case's status as one sentence, shared by the blotter (with the project's name) and the case
 * page (without it): "Cookiecutter’s fix is ready for local review." / "The fix is ready for local review."
 */
export function statusSentence(c: GazetteCase, repo?: string): string {
  const fix = repo ? `${possessive(repo)} fix` : "The fix";
  const status = cardStatus(c);
  if (status.kind === "approved") return `${fix} was approved by SonarQube.`;
  if (status.kind === "ready") {
    if (c.verdict === "verified-locally:no-gate") return `${fix} is ready for local review.`;
    return c.pr ? `${fix} is waiting for review in pull request #${c.pr.number}.` : `${fix} is ready for review.`;
  }
  if (status.kind === "found") return repo ? `The cause in ${repo} is proven; no fix yet.` : "The cause is proven; no fix yet.";
  if (isRejected(c)) return `${fix} was rejected.`;
  if (isStopped(c)) return repo ? `The run on ${repo} stopped early.` : "The run stopped early.";
  const where = repo ?? "the project";
  if (c.verdict === "no victims") return `Every test in ${where} passed in every order.`;
  if (c.verdict === "brittle") return `A test in ${where} fails on its own.`;
  if (c.verdict.startsWith("inconclusive")) return `The case in ${where} was not proven.`;
  if (c.verdict.startsWith("skipped: won't install")) return `${capitalise(where)} could not be installed.`;
  if (c.verdict.startsWith("skipped")) return `${capitalise(where)} was skipped.`;
  return `${capitalise(where)}: ${verdictCopy(c.verdict).label.toLowerCase()}.`;
}

/** What the person must do for a case that needs a human, as one sentence. */
export function humanSentence(c: GazetteCase, repo: string, awaiting: boolean): string {
  if (awaiting) return `${possessive(repo)} fix needs a person to approve or reject it.`;
  if (isRejected(c)) return `${possessive(repo)} fix was rejected; someone should read why.`;
  if (isStopped(c)) return `The run on ${repo} stopped early; someone should check it.`;
  return `${statusSentence(c, repo).slice(0, -1)}; someone should look at it.`;
}

/** "Mafia CI found 5 of 11 known order-dependent tests and accused no innocent test." */
export function scoreSentence(score: { victims: number; found: number; wrongCulprit: number; falsePositive: number }): string {
  if (score.victims === 0) return "The night was scored, but the answer key named no order-dependent tests.";
  const wrong = score.wrongCulprit + score.falsePositive;
  const accused = wrong === 0 ? "accused no innocent test" : `accused ${counted(wrong, "innocent test")}`;
  return `Mafia CI found ${score.found} of ${score.victims} known order-dependent tests and ${accused}.`;
}

/** "Sunday, 20 December 2026", or undefined without a valid night. */
export const longDate = (night: unknown) => (typeof night === "string" ? frontDate(night) : undefined);

// ---------------------------------------------------------------- case words

export interface CaseWords {
  headline: string;
  deck: string;
  story: string[];
  /** What the fix changed, in plain words (after the size sentence). */
  fix?: string;
  /** Whether the words came from the model's checked prose. */
  prose: boolean;
}

/** The recorded runs of all the case's evidence rows. */
const totalRuns = (c: GazetteCase) => c.evidence.reduce((sum, row) => sum + (parseResult(row.result)?.runs ?? 0), 0);

/** "Tirion changed one file (+11 lines, −3)." */
export function fixSizeSentence(c: GazetteCase): string | undefined {
  if (!c.fix) return undefined;
  return `Tirion changed ${counted(c.fix.files, "file")} (+${c.fix.additions} ${c.fix.additions === 1 ? "line" : "lines"}, −${c.fix.deletions}).`;
}

/** The culprit→victim row with the most recorded runs; on a tie, the shorter order (the chat cards' choice). */
export function strongestRun(c: GazetteCase): GazetteCase["evidence"][number] | undefined {
  let best: GazetteCase["evidence"][number] | undefined;
  let most = 0;
  for (const row of c.evidence) {
    const runs = row.label === "culprit→victim" ? (parseResult(row.result)?.runs ?? 0) : 0;
    if (runs > most || (runs === most && runs > 0 && best && row.order.length < best.order.length)) [best, most] = [row, runs];
  }
  return best;
}

/** "failed all 5 times", "failed 3 of 5 times", "failed the one time it ran" (never "1 of 1 times"). */
export function timesWords(failures: number, runs: number): string {
  if (runs === 1) return `${failures ? "failed" : "passed"} the one time it ran`;
  if (failures === 0) return `passed all ${runs} times`;
  return failures === runs ? `failed all ${runs} times` : `failed ${failures} of ${runs} times`;
}

/**
 * The story's sentence about the strongest run: "In a run of 349 tests with the subdirectories test
 * ahead of it, it failed all 5 times.", or "Run right after the subdirectories test, it …" for the
 * culprits and the failing test alone.
 */
export function strongestRunSentence(c: GazetteCase): string | undefined {
  const row = strongestRun(c);
  const result = row ? parseResult(row.result) : undefined;
  if (!row || !result || !c.victim) return undefined;
  const names = caseNames(c);
  const at = row.order.lastIndexOf(c.victim);
  const ahead = (at >= 0 ? row.order.slice(0, at) : row.order).filter((id) => c.culprits.includes(id));
  const tests = ahead.length ? theTests(ahead.map((id) => names.get(id) as string)).replace(/^The/, "the") : "";
  const words = timesWords(result.failures, result.runs);
  if (tests && at === ahead.length && row.order.length === ahead.length + 1) return `Run right after ${tests}, it ${words}.`;
  return `In a run of ${counted(row.order.length, "test")}${tests ? ` with ${tests} ahead of it` : ""}, it ${words}.`;
}

/** The offline story of a proven case: only facts, in short sentences. */
function offlineStory(c: GazetteCase, kill: boolean): string[] {
  const proof = proofOf(c);
  const names = caseNames(c);
  const culprits = joinAnd(c.culprits.map((t) => `the ${names.get(t) as string} test`));
  const paragraphs: string[] = [];
  const first: string[] = [];
  if (kill) first.push(`Last night, a test in ${repoTitle(c)} was killed.`);
  const alone = proof?.alone ? parseResult(proof.alone.result) : undefined;
  if (alone) {
    first.push(
      alone.runs === 1
        ? `Run alone, the test ${alone.failures ? "failed" : "passed"} the one time it ran.`
        : alone.failures === 0
          ? `Run alone, the test passed ${alone.runs} of ${alone.runs} times.`
          : `Run alone, the test failed ${alone.failures} of ${alone.runs} times.`,
    );
  }
  first.push(strongestRunSentence(c) ?? `It failed after ${culprits} ran first.`);
  paragraphs.push(first.join(" "));
  const reverse = proof ? parseResult(proof.reverse.result) : undefined;
  if (reverse) paragraphs.push(reverse.failures === 0 ? "With the order swapped, both passed." : "With the order swapped, it still failed.");
  if (c.fix) paragraphs.push(`Tirion wrote a fix that changed ${counted(c.fix.files, "file")} (+${c.fix.additions}, −${c.fix.deletions}).`);
  return paragraphs;
}

/** What the test that breaks it leaves behind, and why the other one fails (the chat cards' sentences). */
export function whoSentences(c: GazetteCase): [string, string] {
  const classified = Boolean(c.leak) && !c.leak?.startsWith("skipped");
  return leakSentences(classified ? c.leakExplanation : undefined);
}

/**
 * A case's headline, deck and story: the model's checked prose when there is some, else templates
 * built only from the facts.
 */
export function caseWords(c: GazetteCase, prose?: GazetteProse, opts: { kill?: boolean } = {}): CaseWords {
  const written = caseProseOf(prose, c);
  if (written) return { headline: written.headline, deck: written.deck, story: [...written.story], ...(written.fix ? { fix: written.fix } : {}), prose: true };
  const repo = repoTitle(c);
  const copy = verdictCopy(c.verdict);
  if (!isProven(c)) return { headline: `${repo}: ${copy.label.toLowerCase()}`, deck: copy.explanation, story: [copy.explanation], prose: false };
  const runs = totalRuns(c);
  const deck = `${runs ? `${capitalise(counted(runs, "run"))} proved which test broke which.` : "The test that broke the other was found."} ${statusSentence(c)}`;
  return {
    headline: `${repo}: one test was breaking another`,
    deck,
    story: offlineStory(c, opts.kill ?? false),
    ...(c.fix && fixAccepted(c) ? { fix: "The change cleans up after the test." } : {}),
    prose: false,
  };
}

