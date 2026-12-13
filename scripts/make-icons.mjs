#!/usr/bin/env node
/* Makes ui/icons.js: the icon a domain or dot gets from its name.
 *   npm pack lucide-static && tar xzf lucide-static-*.tgz && node scripts/make-icons.mjs package/icons
 * Each line is: icon: words that choose it. A word also matches longer ones (cook → cooking). "=word" only matches exactly, "~word" gives way to any other. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = process.argv[2]; if (!dir) { console.error('Where are the Lucide icons? node scripts/make-icons.mjs package/icons'); process.exit(1); }
const LIST = `
graduation-cap: school college universit education degree campus student
book-open: read book literature novel library story chapter syllabus
flask-conical: science chemist lab experiment research
microscope: biolog microb patholog specimen
atom: physics quantum nuclear atom
calculator: math algebra calculat arithmetic geometry statistic
dna: genetic genom =dna =rna
stethoscope: doctor medic clinic hospital =dr checkup patient physician nurse surgery
heart-pulse: health wellbeing wellness cardio pulse blood fever symptom
dumbbell: fitness gym workout exercise training muscle
footprints: run walk jog hike steps marathon
bike: bike bicycl cycling
moon: sleep night bedtime dream
pill: pill medicine tablet pharma vitamin drug prescription
smile: tooth teeth dentist dental mood happy smile
bean: diet nutrition protein vegan calorie
salad: salad meal vegetable lunch dinner
chef-hat: cook recipe kitchen chef baking
cake: bakery cake birthday dessert pastry
wheat: bread flour grain wheat panaderia
coffee: coffee cafe =tea espresso breakfast
pizza: pizza fastfood snack
utensils: food restaurant eat menu
apple: apple fruit orange banana mango
leaf: environment sustainab nature climate eco green
trees: forest tree park wood jungle
sprout: garden plant grow seed farm agricultur
droplets: water rain river ocean conservation irrigation
recycle: recycl waste trash e-waste
sun: summer solar sunny weather
cloud: cloud storage backup sync
zap: energy electric power battery
flame: fire habit streak candle
mountain: mountain trek climb adventure
palmtree: beach vacation holiday island resort
plane: travel trip flight airport tour abroad
map: map route itinerary geograph direction
map-pin: place location city town address premises village
hotel: hotel hostel booking stay
car: car vehicle driving garage taxi
train-front: train railway metro commute
ship: ship boat sail cargo
truck: supply logistic deliver shipping supplier warehouse chain
briefcase: business work job career office corporate =mu
building-2: company compan organization organisation enterprise building
factory: factory manufactur industr production
store: shop store retail market sales customer
shopping-cart: shopping buy purchase groceries order cart
package: package product parcel inventory stock box
handshake: deal partner negotiat client agreement
presentation: presentation slide pitch meeting workshop conference
megaphone: marketing advert promot campaign announce publicity
target: goal target objective focus milestone aim
trophy: win award trophy achievement competition contest
rocket: launch startup opening release rocket space
landmark: bank government politic museum policy
wallet: wallet expense spending pocket payment
piggy-bank: saving save deposit
hand-coins: finance money fund loan salary income tax price cost invest
trending-up: stock trading growth profit revenue roi trend
receipt: invoice bill receipt
credit-card: credit card subscription digitalpay
scale: law legal court justice compliance permit contract regulation
shield-check: security safe protect insurance privacy
lock: password secret login encryption
code-xml: code coding program develop javascript python =py java html css software script
terminal: terminal command linux shell bash
bug: bug debug error issue fix
test-tube-diagonal: ~test ~testing trial quiz
bot: =ai robot chatbot agent automation gpt llm artificial
brain: brain mind psycholog memory mental neuro think
cpu: tech chip hardware processor computing comput
app-window: app desktop framework interface website browser
smartphone: phone mobile android iphone
laptop: laptop computer macbook device
router: iot router sensor smart
wifi: wifi network internet connection
database: ~data database sql dataset
server: server hosting deploy devops
git-branch: github git repo repository branch
globe: world global language web international culture
languages: translat english hindi spanish french german grammar vocabulary
pen-tool: design figma illustrat logo graphic sketch
palette: art paint colour color drawing creative craft
camera: photo camera photograph image picture selfie
clapperboard: video film movie cinema youtube reel editing
tv: series show netflix television
music: music song audio singer album playlist
guitar: guitar band concert instrument
mic: podcast interview voice speech recording
gamepad-2: game gaming playstation xbox esport
dices: chess board puzzle toy hobby hobbies
volleyball: sport football soccer cricket tennis basketball match
users: people friend team group community attendance staff employee
user-round: person profile contact myself
heart: love family relationship wedding partner marriage
baby: baby child kid parent pregnan
paw-print: pet dog cat animal puppy vet
house: home house apartment rent property
sofa: furniture interior decor room bedroom
wrench: repair ~tool maintenance equipment plumb
hammer: build construction ~project renovat
lightbulb: ~idea inspiration innovat brainstorm concept
notebook-pen: journal diary note writing write blog essay
file-text: report document paper docx thesis file article
folder-open: folder archive collection resource
clipboard-list: ~=plan ~=plans planner planning checklist procedure process requirement survey
list-checks: task todo homework assignment
calendar-days: calendar event schedule date appointment timetable
alarm-clock: deadline reminder time urgent alarm clock
history: history past ancient war heritage
newspaper: news press magazine media
mail: mail email letter inbox newsletter
message-circle: chat message conversation social whatsapp
phone-call: call phonecall helpline
gift: gift present charity donate
party-popper: party celebrat festival diwali christmas
church: religion church prayer spiritual faith temple bible
scissors: hair salon beauty barber tailor
shirt: clothes fashion wardrobe shirt shoes style
sparkles: skincare makeup magic ~=new
key-round: key access license api
puzzle: plugin extension integration module learn lesson course skill tutorial ~check
award: certificate exam grade result mark score
star: =star =stars favourite favorite important ~=best
`.trim().split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1).trim().split(/\s+/)]; });
const num = (t, k, d = 0) => { const m = new RegExp(`\\s${k}="([^"]*)"`).exec(t); return m ? +m[1] : d; }, r2 = (n) => +n.toFixed(2);
function toPath(svg) {
  return [...svg.matchAll(/<(path|circle|ellipse|rect|line|polyline|polygon)\b([^>]*)\/>/g)].map(([, tag, raw]) => {
    const t = ' ' + raw.replace(/\s+/g, ' '), g = (k, d) => num(t, k, d);
    if (tag === 'path') return / d="([^"]*)"/.exec(t)[1].replace(/^m\s*(-?[\d.]+)[\s,]*(-?(?:\d+\.?\d*|\.\d+))\s*(?=([-\d.])?)/, (m, x, y, more) => `M${x} ${y}${more ? 'l' : ''}`);
    if (tag === 'circle' || tag === 'ellipse') { const x = g('cx'), y = g('cy'), a = tag === 'circle' ? g('r') : g('rx'), b = tag === 'circle' ? a : g('ry'); return `M${r2(x - a)} ${y}a${a} ${b} 0 1 0 ${r2(a * 2)} 0a${a} ${b} 0 1 0 ${r2(-a * 2)} 0`; }
    if (tag === 'rect') { const x = g('x'), y = g('y'), w = g('width'), h = g('height'), r = g('rx', g('ry')); return `M${r2(x + r)} ${y}h${r2(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${r2(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${r2(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${r2(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}z`; }
    if (tag === 'line') return `M${g('x1')} ${g('y1')}L${g('x2')} ${g('y2')}`;
    return 'M' + / points="([^"]*)"/.exec(t)[1].trim().split(/[\s,]+/).reduce((s, v, i) => s + (i ? (i % 2 ? ' ' : 'L') : '') + v, '') + (tag === 'polygon' ? 'z' : '');
  }).join('');
}
const out = [], missing = []; for (const [name, words] of LIST) { const f = path.join(dir, name + '.svg'); if (!fs.existsSync(f)) { missing.push(name); continue; } out.push(`  ['${name}', '${words.join(' ')}', '${toPath(fs.readFileSync(f, 'utf8'))}'],`); }
if (missing.length) { console.error('Not in Lucide:', missing.join(', ')); process.exit(1); }
fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'icons.js'), `/* The icon a domain or dot gets from its name. Made by scripts/make-icons.mjs, so change the words there.
 * Icons: Lucide (lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors. Parts from Feather, MIT License, Copyright (c) Cole Bemis. */
(() => {
  'use strict';
  const LIST = [
${out.join('\n')}
  ].map(([id, words, d]) => ({ id, d, words: words.split(' ') }));
  const KIND = { person: 'user-round', project: 'hammer', goal: 'target', task: 'list-checks', event: 'calendar-days', idea: 'lightbulb', document: 'file-text', file: 'file-text', asset: 'camera', journal: 'notebook-pen', repository: 'git-branch', organization: 'building-2', chat: 'message-circle', device: 'laptop', note: 'notebook-pen', concept: 'lightbulb', domain: 'star' };
  const by = new Map(LIST.map((x) => [x.id, x])), seen = new Map();
  /* one letter wrong is still the same word: “attendence” */
  function close(a, b) { if (Math.abs(a.length - b.length) > 1 || b.length < 7) return false; let i = 0, j = 0, miss = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++miss > 1) return false; if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; } } return miss + (a.length - i) + (b.length - j) <= 1; }
  /* the longest word that fits wins; an earlier word in the name wins a tie */
  function match(name) {
    const key = String(name).toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, ''); if (seen.has(key)) return seen.get(key);
    const words = key.replace(/\\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9-]+/).filter(Boolean); let best = null, top = 0;
    words.forEach((w, at) => { for (const x of LIST) for (const raw of x.words) { const weak = raw[0] === '~', q = weak ? raw.slice(1) : raw, exact = q[0] === '=', k = exact ? q.slice(1) : q, sure = w === k || (!exact && k.length > 2 && (k.length > 3 ? w.startsWith(k) : w === k + 's')); const s = sure ? (weak ? 1.5 : Math.min(k.length, 8) + (w === k ? 2 : 0)) - at * 0.1 : !exact && !weak && close(w, k) ? 2.5 : 0; if (s > top) { top = s; best = x; } } });
    if (seen.size > 4000) seen.clear(); seen.set(key, best); return best;
  }
  const get = (name, kind) => match(name) || by.get(KIND[kind]) || by.get('star');
  window.NeuroIcons = { LIST, match, get, svg: (name, kind) => \`<svg viewBox="0 0 24 24"><path d="\${get(name, kind).d}"/></svg>\` };
})();
`); console.log(`ui/icons.js · ${out.length} icons`);
