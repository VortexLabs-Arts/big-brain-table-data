// Vérifie un fichier ouvertes.json : structure, raretés, noms vides, doublons. Code de sortie 1 si problème.
// node scripts/verifier_donnees.mjs public/ouvertes.json
import { readFileSync } from "node:fs";
import { normaliser } from "./build_open.mjs";

const d = JSON.parse(readFileSync(process.argv[2] || "public/ouvertes.json", "utf8"));
const MATIERES = ["geographie", "histoire", "maths", "physique", "litterature", "culture"];
const problemes = [];
if (!Array.isArray(d.sujets) || d.sujets.length < 40) problemes.push(`seulement ${d.sujets?.length} sujets`);
if (JSON.stringify(d.points) !== "[10,25,45,65,85,100]") problemes.push("points inattendus");
const ids = new Set();
let reponses = 0;
for (const s of d.sujets) {
  if (ids.has(s.id)) problemes.push(`sujet en double : ${s.id}`);
  ids.add(s.id);
  if (!MATIERES.includes(s.matiere)) problemes.push(`${s.id} : matière inconnue ${s.matiere}`);
  if (!s.q?.fr || !s.q?.en) problemes.push(`${s.id} : question sans fr/en`);
  if (s.r.length < 8) problemes.push(`${s.id} : seulement ${s.r.length} réponses`);
  const parRarete = [0, 0, 0, 0, 0, 0];
  let precedent = Infinity;
  for (const r of s.r) {
    reponses++;
    const [fr, en, rarete, sl] = r;
    if (!fr || !en || !normaliser(fr) || !normaliser(en)) problemes.push(`${s.id} : nom vide ${JSON.stringify(r)}`);
    if (!(rarete >= 1 && rarete <= 6)) problemes.push(`${s.id} : rareté ${rarete}`);
    if (sl > precedent) problemes.push(`${s.id} : pas trié par popularité`);
    precedent = sl;
    parRarete[rarete - 1]++;
  }
  // Les raretés doivent aller du plus connu au moins connu
  const raretes = s.r.map((r) => r[2]);
  if (raretes.some((v, i) => i > 0 && v < raretes[i - 1])) problemes.push(`${s.id} : raretés pas croissantes`);
  if (parRarete[0] === 0 || parRarete[5] === 0) problemes.push(`${s.id} : il manque classique ou légendaire ${parRarete}`);
}
const parMatiere = Object.fromEntries(MATIERES.map((m) => [m, d.sujets.filter((s) => s.matiere === m).length]));
for (const m of MATIERES) if (parMatiere[m] === 0) problemes.push(`aucun sujet en ${m}`);
console.log(`${d.sujets.length} sujets, ${reponses} réponses, généré le ${d.genere}`);
console.log("par matière :", JSON.stringify(parMatiere));
const ex = d.sujets.find((s) => s.id === "bateaux") || d.sujets[0];
console.log(`exemple « ${ex.q.fr} » :`, [1, 2, 3, 4, 5, 6].map((k) => `${d.raretes[k - 1]}=${ex.r.find((r) => r[2] === k)?.[0]}`).join(", "));
if (problemes.length) {
  console.error("PROBLÈMES :\n- " + problemes.join("\n- "));
  process.exit(1);
}
console.log("OK : données correctes");
