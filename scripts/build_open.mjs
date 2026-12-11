#!/usr/bin/env node
// build_open.mjs : fabrique les données des QUESTIONS OUVERTES de Big Brain Table depuis Wikidata (CC0).
//
// Pour chaque sujet de sujets.mjs : liste des réponses (noms et alias en français et en anglais ;
// à défaut, le nom « multilingue » de Wikidata),
// classées par popularité (nombre de liens Wikipédia = « sitelinks »), avec une rareté sur 6 niveaux :
//   1 classique (10 pts) · 2 commun (25) · 3 pas commun (45) · 4 épique (65) · 5 obscur (85) · 6 légendaire (100)
//
// Utilisation :
//   node scripts/build_open.mjs                       → écrit public/ouvertes.json et public/index.json
//   node scripts/build_open.mjs --out dossier         → autre dossier de sortie
//   node scripts/build_open.mjs --only fruits,sports  → seulement ces sujets (pour tester)
//   node scripts/build_open.mjs --luau dossier        → écrit aussi les modules Luau de secours (un par matière)
//
// Politesse envers Wikidata : un User-Agent clair, une requête à la fois, une pause entre deux requêtes,
// et des réessais espacés (en respectant « Retry-After ») si le service est occupé.
// Si un sujet échoue, on garde ses réponses de la version précédente (si elle existe).
// Aucune dépendance : Node 18 ou plus (fetch intégré).

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { SUJETS } from "./sujets.mjs";

const POINT_FINAL = "https://query.wikidata.org/sparql";
const USER_AGENT = "BigBrainTableData/1.0 (Roblox quiz game; https://github.com/VortexLabs-Arts/big-brain-table-data) Node.js";
const PAUSE_MS = 1500; // entre deux requêtes
const ESSAIS_DEFAUT = 4; // « --essais 1 » pour tester vite
const DELAI_MAX_MS = 60000; // une requête trop longue est abandonnée
const ALIAS_MAX = 4; // par langue et par réponse
const SUJETS_MIN = 40; // en dessous, on considère que la génération a échoué

export const RARETES = ["classique", "commun", "pas_commun", "epique", "obscur", "legendaire"];
export const POINTS = [10, 25, 45, 65, 85, 100];
// Part des réponses (les plus populaires d'abord) dans chaque rareté
const PARTS = [0.1, 0.15, 0.2, 0.2, 0.2, 0.15];

// ---------- Arguments ----------
const args = process.argv.slice(2);
function option(nom) {
  const i = args.indexOf(nom);
  return i >= 0 ? args[i + 1] : undefined;
}
const SORTIE = option("--out") || "public";
const SEULEMENT = option("--only")?.split(",");
const LUAU = option("--luau");

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Requête SPARQL ----------
// « optimizer None » : le moteur de Wikidata suit l'ordre écrit (sinon il réordonne parfois la requête
// et dépasse la limite de 60 s). Le tri par popularité et la limite sont faits dans la sous-requête,
// pour ne chercher les noms que des éléments gardés.
function requete(sujet) {
  return `SELECT ?item ?sl ?fr ?en
  (GROUP_CONCAT(DISTINCT ?afr; separator="|") AS ?afrs)
  (GROUP_CONCAT(DISTINCT ?aen; separator="|") AS ?aens)
WHERE {
  hint:Query hint:optimizer "None" .
  {
    SELECT DISTINCT ?item ?sl WHERE {
      ${sujet.where}
      ?item wikibase:sitelinks ?sl . FILTER(?sl >= ${sujet.min ?? 0})
      ${(sujet.sauf ?? []).map((m) => `FILTER NOT EXISTS { ?item wdt:P106 wd:${m} }`).join(" ")}
      ${sujet.exclure?.length ? `FILTER(?item NOT IN (${sujet.exclure.map((q) => "wd:" + q).join(", ")}))` : ""}
    }
    ORDER BY DESC(?sl)
    LIMIT ${Math.round((sujet.max ?? 150) * 1.6)}
  }
  # Noms : beaucoup de personnes n'ont plus qu'un nom « mul » (multilingue) sur Wikidata, sans nom fr ni en
  OPTIONAL { ?item rdfs:label ?lfr . FILTER(LANG(?lfr) = "fr") }
  OPTIONAL { ?item rdfs:label ?len . FILTER(LANG(?len) = "en") }
  OPTIONAL { ?item rdfs:label ?lmul . FILTER(LANG(?lmul) = "mul") }
  BIND(COALESCE(?lfr, ?lmul, ?len) AS ?fr)
  BIND(COALESCE(?len, ?lmul, ?lfr) AS ?en)
  FILTER(BOUND(?fr) && BOUND(?en))
  OPTIONAL { ?item skos:altLabel ?afr . FILTER(LANG(?afr) = "fr") }
  OPTIONAL { ?item skos:altLabel ?aen . FILTER(LANG(?aen) = "en" || LANG(?aen) = "mul") }
}
GROUP BY ?item ?sl ?fr ?en
ORDER BY DESC(?sl)
LIMIT ${sujet.max ?? 150}`;
}

async function interroger(sparql) {
  let attente = 5000;
  const ESSAIS = Number(option("--essais")) || ESSAIS_DEFAUT;
  for (let essai = 1; essai <= ESSAIS; essai++) {
    const controle = new AbortController();
    const minuteur = setTimeout(() => controle.abort(), DELAI_MAX_MS);
    try {
      const url = POINT_FINAL + "?format=json&query=" + encodeURIComponent(sparql);
      const rep = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/sparql-results+json" },
        signal: controle.signal,
      });
      if (rep.status === 429 || rep.status >= 500) {
        const apres = Number(rep.headers.get("retry-after"));
        const pause = Number.isFinite(apres) && apres > 0 ? apres * 1000 : attente;
        console.warn(`  … Wikidata occupé (${rep.status}), nouvel essai dans ${Math.round(pause / 1000)} s`);
        await dormir(pause);
        attente *= 2;
        continue;
      }
      if (!rep.ok) {
        throw new Error(`HTTP ${rep.status} : ${(await rep.text()).slice(0, 300)}`);
      }
      return (await rep.json()).results.bindings;
    } catch (e) {
      if (essai === ESSAIS) throw e;
      console.warn(`  … erreur (${e.name === "AbortError" ? "trop long" : e.message}), nouvel essai dans ${attente / 1000} s`);
      await dormir(attente);
      attente *= 2;
    } finally {
      clearTimeout(minuteur);
    }
  }
  throw new Error("trop d'essais");
}

// ---------- Nettoyage des noms ----------
const MOTS_INTERDITS = /^(Q\d+|http)/;
function propre(s) {
  if (typeof s !== "string") return null;
  s = s.replace(/\s+/g, " ").trim();
  if (!s || s.length > 45 || MOTS_INTERDITS.test(s)) return null;
  return s;
}
// Forme comparable : minuscules, sans accents, sans article, lettres et chiffres seulement
// (la même règle que AnswerChecker.normaliser dans le jeu)
export function normaliser(s) {
  let t = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  t = t.replace(/[’‘ʼ`]/g, "'").replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/ß/g, "ss").trim();
  t = t.replace(/^(l'|le |la |les |un |une |the |a |an )/, "");
  return t.replace(/[\s\p{P}\p{S}]/gu, "");
}
function sansParentheses(s) {
  return s.replace(/\s*\([^)]*\)\s*/g, " ").trim();
}
// Nom de famille d'une personne (dernier mot), s'il est assez long
function nomDeFamille(s) {
  const mots = sansParentheses(s).split(" ").filter(Boolean);
  if (mots.length < 2) return null;
  const dernier = mots[mots.length - 1];
  if (dernier.length < 4 || /^(I|II|III|IV|V|VI|VII|VIII|IX|X|Jr\.?|Sr\.?)$/i.test(dernier)) return null;
  return dernier;
}

function reponsesDuSujet(sujet, lignes) {
  const vues = new Set();
  const reponses = [];
  for (const l of lignes) {
    const id = l.item.value.split("/").pop();
    if (vues.has(id)) continue;
    vues.add(id);
    const fr = propre(sansParentheses(l.fr?.value ?? ""));
    const en = propre(sansParentheses(l.en?.value ?? ""));
    if (!fr || !en) continue;
    const dejaNormalises = new Set([normaliser(fr), normaliser(en)]);
    const alias = [];
    const ajouterAlias = (a) => {
      a = propre(a && sansParentheses(a));
      if (!a) return;
      // Pas de codes (« FR-75 », « USA ») ni d'alias avec des chiffres si le nom n'en a pas
      if (/\d/.test(a) && !/\d/.test(fr + en)) return;
      if (/^[A-Z0-9\-. ]{2,6}$/.test(a)) return;
      const n = normaliser(a);
      if (n.length < 2 || dejaNormalises.has(n)) return;
      dejaNormalises.add(n);
      alias.push(a);
    };
    const afr = (l.afrs?.value ?? "").split("|").slice(0, 12);
    const aen = (l.aens?.value ?? "").split("|").slice(0, 12);
    afr.filter((a) => propre(a)).slice(0, ALIAS_MAX).forEach(ajouterAlias);
    aen.filter((a) => propre(a)).slice(0, ALIAS_MAX).forEach(ajouterAlias);
    if (sujet.noms === "personne") {
      ajouterAlias(nomDeFamille(fr));
      ajouterAlias(nomDeFamille(en));
    }
    if (!normaliser(fr) || !normaliser(en)) continue;
    reponses.push({ id, fr, en, sl: Number(l.sl.value), alias });
  }
  // Rareté : rang de popularité dans le sujet (déjà trié du plus connu au moins connu)
  const n = reponses.length;
  reponses.forEach((r, i) => {
    let cumul = 0;
    let niveau = RARETES.length;
    for (let k = 0; k < PARTS.length; k++) {
      cumul += PARTS[k];
      if ((i + 0.5) / n <= cumul) {
        niveau = k + 1;
        break;
      }
    }
    r.rarete = niveau;
  });
  return reponses;
}

// ---------- Programme ----------
async function principal() {
  const fichier = path.join(SORTIE, "ouvertes.json");
  let ancien = null;
  if (existsSync(fichier)) {
    try {
      ancien = JSON.parse(await readFile(fichier, "utf8"));
    } catch {
      ancien = null;
    }
  }
  const anciensSujets = new Map((ancien?.sujets ?? []).map((s) => [s.id, s]));

  const choisis = SEULEMENT ? SUJETS.filter((s) => SEULEMENT.includes(s.id)) : SUJETS;
  const sujets = [];
  const rapport = [];
  for (const [k, sujet] of choisis.entries()) {
    if (k > 0) await dormir(PAUSE_MS);
    process.stdout.write(`[${k + 1}/${choisis.length}] ${sujet.id} … `);
    try {
      const lignes = await interroger(requete(sujet));
      const reponses = reponsesDuSujet(sujet, lignes);
      if (reponses.length < 8) throw new Error(`seulement ${reponses.length} réponses`);
      sujets.push({
        id: sujet.id,
        matiere: sujet.matiere,
        q: sujet.q,
        // Réponse : [nom fr, nom en, rareté 1-6, popularité, alias…]
        r: reponses.map((r) => [r.fr, r.en, r.rarete, r.sl, ...r.alias]),
      });
      console.log(`${reponses.length} réponses (ex. ${reponses.slice(0, 3).map((r) => r.fr).join(", ")} … ${reponses.at(-1).fr})`);
      rapport.push({ id: sujet.id, ok: true, n: reponses.length });
    } catch (e) {
      const garde = anciensSujets.get(sujet.id);
      if (garde) {
        sujets.push(garde);
        console.log(`ÉCHEC (${e.message}) → version précédente gardée (${garde.r.length} réponses)`);
      } else {
        console.log(`ÉCHEC (${e.message}) → sujet ignoré`);
      }
      rapport.push({ id: sujet.id, ok: false, erreur: e.message });
    }
  }

  const donnees = {
    version: 1,
    genere: new Date().toISOString(),
    source: "Wikidata (https://www.wikidata.org)",
    licence: "CC0 1.0 (domaine public)",
    raretes: RARETES,
    points: POINTS,
    format: "r = [nom fr, nom en, rareté 1-6, nombre de liens Wikipédia, alias…]",
    sujets,
  };
  await mkdir(SORTIE, { recursive: true });
  const json = JSON.stringify(donnees);
  await writeFile(fichier, json);
  const parMatiere = {};
  for (const s of sujets) parMatiere[s.matiere] = (parMatiere[s.matiere] ?? 0) + 1;
  await writeFile(
    path.join(SORTIE, "index.json"),
    JSON.stringify({ genere: donnees.genere, licence: donnees.licence, fichiers: ["ouvertes.json"], sujets: sujets.length, parMatiere, octets: json.length }, null, 2)
  );
  await writeFile(path.join(SORTIE, "index.html"), pageAccueil(donnees, parMatiere));
  console.log(`\n${sujets.length} sujets écrits dans ${fichier} (${Math.round(json.length / 1024)} Ko). Par matière : ${JSON.stringify(parMatiere)}`);

  if (LUAU) await ecrireLuau(donnees, LUAU);

  const echecs = rapport.filter((r) => !r.ok);
  if (echecs.length) console.warn(`Sujets en échec : ${echecs.map((e) => e.id).join(", ")}`);
  if (!SEULEMENT && sujets.length < SUJETS_MIN) {
    console.error(`Seulement ${sujets.length} sujets (minimum ${SUJETS_MIN}) : échec.`);
    process.exit(1);
  }
}

function pageAccueil(d, parMatiere) {
  const lignes = d.sujets.map((s) => `<li><b>${s.q.fr}</b> (${s.matiere}, ${s.r.length} réponses)</li>`).join("\n");
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Big Brain Table – données</title></head>
<body style="font-family:sans-serif;max-width:760px;margin:2em auto">
<h1>Big Brain Table – questions ouvertes</h1>
<p>Fichier pour le jeu : <a href="ouvertes.json">ouvertes.json</a> · résumé : <a href="index.json">index.json</a></p>
<p>Généré le ${d.genere} depuis Wikidata. Licence des données : CC0 1.0 (domaine public).</p>
<p>${d.sujets.length} sujets : ${Object.entries(parMatiere).map(([m, n]) => `${m} ${n}`).join(", ")}</p>
<ul>${lignes}</ul></body></html>\n`;
}

// Modules Luau de secours : un par matière, chacun renvoie le JSON de ses sujets (décodé par le jeu)
async function ecrireLuau(d, dossier) {
  await mkdir(dossier, { recursive: true });
  const matieres = [...new Set(d.sujets.map((s) => s.matiere))];
  for (const m of matieres) {
    const morceau = { ...d, sujets: d.sujets.filter((s) => s.matiere === m) };
    const json = JSON.stringify(morceau);
    if (json.includes("]==]")) throw new Error("JSON incompatible avec une chaîne longue Luau");
    const nom = "Ouvertes_" + m;
    const source = `-- ${nom} : copie de secours des questions ouvertes (${m}), générée par scripts/build_open.mjs.
-- Données : Wikidata, licence CC0 1.0. Ne pas modifier à la main : relancer le script.
-- Généré le ${d.genere} · ${morceau.sujets.length} sujets.
return [==[${json}]==]
`;
    await writeFile(path.join(dossier, nom + ".lua"), source);
    console.log(`Luau : ${nom}.lua (${Math.round(source.length / 1024)} Ko)`);
  }
}

// Lancé directement (pas importé par verifier_donnees.mjs)
if (process.argv[1]?.endsWith("build_open.mjs")) principal().catch((e) => {
  console.error(e);
  process.exit(1);
});
