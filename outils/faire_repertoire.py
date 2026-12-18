# =====================================================================
# faire_repertoire.py — Prépare la base des ouvertures pour l'entraînement
# ---------------------------------------------------------------------
# Source : la base libre de Lichess (github.com/lichess-org/chess-openings,
# licence CC0) : 3 865 variantes nommées, avec leurs coups.
#
# Ce que fait ce programme :
#  1. Lit les 5 fichiers a.tsv … e.tsv (code ECO, nom, coups).
#  2. Range chaque variante dans sa « famille » (le nom avant « : »,
#     ex. « Sicilian Defense »).
#  3. Regroupe certaines familles en une seule ouverture de répertoire
#     (ex. « Gambit dame » = Queen's Gambit + Accepted + Declined + Slav…).
#  4. Décide si c'est une ouverture des BLANCS ou des NOIRS (voir camp()).
#  5. Donne un nom français aux ouvertures connues.
#  6. Écrit app/donnees/repertoire.json, lu par l'appli.
#
# Lancer :  python3 outils/faire_repertoire.py /chemin/vers/chess-openings
# (il faut le module « chess » : pip install chess)
# =====================================================================
import csv, json, re, sys, collections
import chess

SOURCE = sys.argv[1] if len(sys.argv) > 1 else '/tmp/chess-openings'
SORTIE = 'app/donnees/repertoire.json'

# --- Familles réunies en une seule ouverture (ce qu'on rencontre en la jouant) ---
GROUPES = {
    "Queen's Gambit": ["Queen's Gambit", "Queen's Gambit Declined", "Queen's Gambit Accepted", "Slav Defense",
                       "Semi-Slav Defense", "Semi-Slav Defense Accepted", "Tarrasch Defense"],
    "King's Gambit": ["King's Gambit", "King's Gambit Accepted", "King's Gambit Declined"],
    "Blackmar-Diemer Gambit": ["Blackmar-Diemer Gambit", "Blackmar-Diemer Gambit Accepted", "Blackmar-Diemer Gambit Declined"],
    "Danish Gambit": ["Danish Gambit", "Danish Gambit Accepted", "Danish Gambit Declined"],
    "Center Game": ["Center Game", "Center Game Accepted"],
    "Latvian Gambit": ["Latvian Gambit", "Latvian Gambit Accepted"],
    "Benko Gambit": ["Benko Gambit", "Benko Gambit Accepted", "Benko Gambit Declined"],
    "Englund Gambit": ["Englund Gambit", "Englund Gambit Declined"],
    "Blumenfeld Countergambit": ["Blumenfeld Countergambit", "Blumenfeld Countergambit Accepted"],
    "London System": ["London System", "London System, with Be2", "London System, with Bd3"],
    "Vienna Game": ["Vienna Game", "Vienna Gambit, with Max Lange Defense"],
    "King's Indian Attack": ["King's Indian Attack", "King's Indian Attack, with Bf5", "King's Indian Attack, with e6"],
    "Queen's Indian Defense": ["Queen's Indian Defense", "Queen's Indian Accelerated", "Queen's Indian Defense, with e3",
                               "Queen's Indian Defense, with e3, Bb4+ Line", "Pseudo Queen's Indian Defense"],
    "Rapport-Jobava System": ["Rapport-Jobava System", "Rapport-Jobava System, with e6"],
}

# --- Camp forcé quand les règles automatiques se trompent ---
CAMP_FORCE = {"Four Knights Game": 'w', "Formation": 'w', "Creepy Crawly Formation": 'b', "Lasker Simul Special": 'b',
              "Queen's Indian Defense": 'b', "Colle System": 'w', "Amsterdam Attack": 'w', "Global Opening": 'w'}

# --- Noms français (les autres gardent leur nom anglais) ---
FR = {
    "Sicilian Defense": "Défense sicilienne", "Ruy Lopez": "Partie espagnole", "French Defense": "Défense française",
    "Italian Game": "Partie italienne", "English Opening": "Ouverture anglaise", "Caro-Kann Defense": "Défense Caro-Kann",
    "King's Indian Defense": "Défense est-indienne", "Nimzo-Indian Defense": "Défense nimzo-indienne",
    "Queen's Pawn Game": "Partie du pion dame", "Dutch Defense": "Défense hollandaise", "Benoni Defense": "Défense Benoni",
    "Grünfeld Defense": "Défense Grünfeld", "Queen's Indian Defense": "Défense ouest-indienne",
    "Alekhine Defense": "Défense Alekhine", "Scotch Game": "Partie écossaise", "Indian Defense": "Défense indienne",
    "Petrov's Defense": "Défense Petrov (russe)", "Four Knights Game": "Partie des quatre cavaliers",
    "Zukertort Opening": "Ouverture Zukertort (1.Cf3)", "Scandinavian Defense": "Défense scandinave",
    "Philidor Defense": "Défense Philidor", "Réti Opening": "Ouverture Réti", "Nimzowitsch Defense": "Défense Nimzowitsch",
    "Vienna Game": "Partie viennoise", "Bishop's Opening": "Ouverture du fou", "Modern Defense": "Défense moderne",
    "King's Pawn Game": "Partie du pion roi", "Van Geet Opening": "Ouverture Van Geet (1.Cc3)",
    "Pterodactyl Defense": "Défense ptérodactyle", "Catalan Opening": "Ouverture catalane", "Pirc Defense": "Défense Pirc",
    "Bird Opening": "Ouverture Bird", "Polish Opening": "Ouverture polonaise (1.b4)",
    "Neo-Grünfeld Defense": "Défense néo-Grünfeld", "Bogo-Indian Defense": "Défense Bogo-indienne",
    "King's Indian Attack": "Attaque est-indienne", "Hungarian Opening": "Ouverture hongroise (1.g3)",
    "Grob Opening": "Ouverture Grob (1.g4)", "Nimzo-Larsen Attack": "Attaque Nimzo-Larsen (1.b3)",
    "Center Game": "Partie du centre", "Blackmar-Diemer Gambit": "Gambit Blackmar-Diemer", "Latvian Gambit": "Gambit letton",
    "Ponziani Opening": "Ouverture Ponziani", "Old Indian Defense": "Défense vieille-indienne", "Rat Defense": "Défense du rat",
    "Trompowsky Attack": "Attaque Trompowsky", "Kádas Opening": "Ouverture Kádas (1.h4)", "Englund Gambit": "Gambit Englund",
    "Richter-Veresov Attack": "Attaque Richter-Veresov", "Owen Defense": "Défense Owen", "Benko Gambit": "Gambit Benko",
    "Ware Opening": "Ouverture Ware (1.a4)", "English Defense": "Défense anglaise", "Torre Attack": "Attaque Torre",
    "Three Knights Opening": "Partie des trois cavaliers", "Rubinstein Opening": "Ouverture Rubinstein",
    "Lion Defense": "Défense du lion", "Barnes Opening": "Ouverture Barnes (1.f3)", "Borg Defense": "Défense Borg",
    "St. George Defense": "Défense Saint-Georges", "Mieses Opening": "Ouverture Mieses (1.d3)",
    "London System": "Système de Londres", "Elephant Gambit": "Gambit de l'éléphant", "Colle System": "Système Colle",
    "Queen's Gambit": "Gambit dame", "King's Gambit": "Gambit du roi", "Danish Gambit": "Gambit danois",
    "Blumenfeld Countergambit": "Contre-gambit Blumenfeld", "Portuguese Opening": "Ouverture portugaise",
    "King's Knight Opening": "Ouverture du cavalier roi", "Hippopotamus Defense": "Défense hippopotame",
    "Polish Defense": "Défense polonaise", "Mexican Defense": "Défense mexicaine", "Kangaroo Defense": "Défense kangourou",
    "Horwitz Defense": "Défense Horwitz", "Amazon Attack": "Attaque amazone", "Dresden Opening": "Ouverture de Dresde",
    "Bongcloud Attack": "Attaque Bongcloud", "Irish Gambit": "Gambit irlandais", "Duras Gambit": "Gambit Duras",
    "Czech Defense": "Défense tchèque", "Basque Opening": "Ouverture basque", "Canard Opening": "Ouverture Canard",
    "Paleface Attack": "Attaque Paleface", "Rapport-Jobava System": "Système Rapport-Jobava", "Slav Indian": "Slave-indienne",
    "Wade Defense": "Défense Wade", "Vulture Defense": "Défense vautour", "Valencia Opening": "Ouverture de Valence",
    "Saragossa Opening": "Ouverture Saragosse (1.c3)", "Robatsch Defense": "Défense Robatsch",
    "Montevideo Defense": "Défense Montevideo", "Lemming Defense": "Défense lemming", "Gunderam Defense": "Défense Gunderam",
    "Fried Fox Defense": "Défense du renard frit", "East Indian Defense": "Défense est-indienne (avec Cf3)",
    "Döry Defense": "Défense Döry", "Carr Defense": "Défense Carr", "Australian Defense": "Défense australienne",
    "Barnes Defense": "Défense Barnes", "Goldsmith Defense": "Défense Goldsmith", "Ware Defense": "Défense Ware",
    "Zukertort Defense": "Défense Zukertort", "Mikenas Defense": "Défense Mikenas", "Zaire Defense": "Défense zaïroise",
    "Clemenz Opening": "Ouverture Clemenz (1.h3)", "Anderssen's Opening": "Ouverture Anderssen (1.a3)",
    "Amar Opening": "Ouverture Amar (1.Ch3)", "Sodium Attack": "Attaque sodium (1.Ca3)",
    "Van't Kruijs Opening": "Ouverture Van't Kruijs (1.e3)", "English Orangutan": "Orang-outan anglais",
    "Yusupov-Rubinstein System": "Système Youssoupov-Rubinstein", "Polish Opening, with d5": "Ouverture polonaise avec …d5",
    "King's Pawn Opening": "Ouverture du pion roi (1.e4 e5)", "Queen's Pawn, Mengarini Attack": "Attaque Mengarini",
    "Marienbad System": "Système Marienbad", "Global Opening": "Ouverture globale", "Formation": "Formation",
    "Creepy Crawly Formation": "Formation rampante", "Lasker Simul Special": "Spéciale simultanée Lasker",
    "Amsterdam Attack": "Attaque d'Amsterdam",
    # sous-familles rangées dans un groupe
    "Queen's Gambit Declined": "Gambit dame refusé", "Queen's Gambit Accepted": "Gambit dame accepté",
    "Slav Defense": "Défense slave", "Semi-Slav Defense": "Défense semi-slave", "Semi-Slav Defense Accepted": "Semi-slave acceptée",
    "Tarrasch Defense": "Défense Tarrasch", "King's Gambit Accepted": "Gambit du roi accepté",
    "King's Gambit Declined": "Gambit du roi refusé", "Blackmar-Diemer Gambit Accepted": "Blackmar-Diemer accepté",
    "Blackmar-Diemer Gambit Declined": "Blackmar-Diemer refusé", "Danish Gambit Accepted": "Gambit danois accepté",
    "Danish Gambit Declined": "Gambit danois refusé", "Center Game Accepted": "Partie du centre acceptée",
    "Latvian Gambit Accepted": "Gambit letton accepté", "Benko Gambit Accepted": "Gambit Benko accepté",
    "Benko Gambit Declined": "Gambit Benko refusé", "Englund Gambit Declined": "Gambit Englund refusé",
    "Blumenfeld Countergambit Accepted": "Blumenfeld accepté", "Vienna Gambit, with Max Lange Defense": "Gambit viennois, défense Max Lange",
    "Queen's Indian Accelerated": "Ouest-indienne accélérée", "Pseudo Queen's Indian Defense": "Pseudo ouest-indienne",
}

def lire():
    lignes = []
    for f in 'abcde':
        with open(f'{SOURCE}/{f}.tsv', encoding='utf-8') as fichier:
            for r in csv.DictReader(fichier, delimiter='\t'):
                coups = [t for t in r['pgn'].split() if not re.match(r'^\d+\.$', t)]
                lignes.append({'eco': r['eco'], 'nom': r['name'], 'coups': coups})
    return lignes

def camp(nom, lignes_famille, nom_position):
    """Blancs ('w') ou Noirs ('b') : qui CHOISIT cette ouverture ?"""
    if nom in CAMP_FORCE:
        return CAMP_FORCE[nom]
    base = nom.split(',')[0]
    gambit_reponse = base.endswith(' Accepted') or base.endswith(' Declined')
    # Ce qui commence vraiment l'ouverture : le premier coup où la position porte ce nom.
    parites = collections.Counter()
    for l in lignes_famille:
        b = chess.Board()
        for i, c in enumerate(l['coups']):
            b.push_san(c)
            if nom_position.get(b.epd(), '').split(':')[0] == nom:
                parites['w' if i % 2 == 0 else 'b'] += 1
                break
    par_parite = parites.most_common(1)[0][0] if parites else 'w'
    if gambit_reponse:                 # « Gambit X accepté » : c'est l'autre camp qui répond
        return par_parite
    if re.search(r'Defen[cs]e|Countergambit|Indian(?! Attack)', base):
        return 'b'
    if 'Gambit' in base:               # un gambit : le camp de celui qui joue le coup du gambit
        return par_parite
    if re.search(r'Opening|Attack|Game|System', base):
        return 'w'
    return par_parite

def plage_eco(lignes):
    ecos = sorted({l['eco'] for l in lignes})
    return ecos[0] if len(ecos) == 1 else f'{ecos[0]}–{ecos[-1]}'

def main():
    lignes = lire()
    nom_position = {}
    for l in lignes:
        b = chess.Board()
        for c in l['coups']:
            b.push_san(c)
        nom_position[b.epd()] = l['nom']
    familles = collections.defaultdict(list)
    for l in lignes:
        familles[l['nom'].split(':')[0]].append(l)

    # Ouvertures = groupes + familles restantes
    dans_un_groupe = {f: g for g, fs in GROUPES.items() for f in fs}
    ouvertures = collections.OrderedDict()
    for f, ls in familles.items():
        cle = dans_un_groupe.get(f, f)
        ouvertures.setdefault(cle, []).extend(ls)

    # nomsFr : nom français de chaque famille (pour afficher « Défense slave: Exchange Variation »)
    sortie = {'version': 1, 'source': 'lichess-org/chess-openings (CC0)', 'nomsFr': {f: FR[f] for f in familles if f in FR},
              'ouvertures': [], 'lignes': []}
    for cle, ls in sorted(ouvertures.items(), key=lambda kv: -len(kv[1])):
        c = camp(cle, familles.get(cle, ls), nom_position) if cle in familles else camp(GROUPES[cle][0], familles[GROUPES[cle][0]], nom_position)
        # Ordre des variantes : dans l'ordre de l'arbre des coups (les plus jouées d'abord n'existe pas
        # dans la base : on trie par coups, ce qui met les sous-variantes juste après leur variante).
        ls = sorted(ls, key=lambda l: (l['coups'], l['nom']))
        idx = len(sortie['ouvertures'])
        sortie['ouvertures'].append({
            'id': re.sub(r'[^a-z0-9]+', '-', cle.lower()).strip('-'),
            'nom': FR.get(cle, cle), 'nomEn': cle, 'camp': c, 'eco': plage_eco(ls), 'nb': len(ls),
            'familles': sorted({l['nom'].split(':')[0] for l in ls}),
        })
        for l in ls:
            sortie['lignes'].append([idx, l['eco'], l['nom'], ' '.join(l['coups'])])

    with open(SORTIE, 'w', encoding='utf-8') as f:
        json.dump(sortie, f, ensure_ascii=False, separators=(',', ':'))
    nb_w = sum(1 for o in sortie['ouvertures'] if o['camp'] == 'w')
    print(f"{len(sortie['lignes'])} variantes, {len(sortie['ouvertures'])} ouvertures "
          f"({nb_w} des Blancs, {len(sortie['ouvertures']) - nb_w} des Noirs) → {SORTIE}")

if __name__ == '__main__':
    main()
