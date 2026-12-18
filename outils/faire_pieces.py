# Transforme les 11 pièces générées avec Nano Banana en un jeu de pièces pour l'appli.
# - recadre chaque pièce, la remet à une taille cohérente (le pion plus petit que le roi…),
# - crée le pion blanc manquant en « éclaircissant » le pion noir,
# - écrit pieces/perso.css (images intégrées en base64, comme les autres jeux).
from PIL import Image
import numpy as np, base64, io

U = '/mnt/user-data/uploads/'
FICHIERS = {'wK':'7024089f','wQ':'415457ba','wB':'71f78ad5','wN':'8c2f8dde','wR':'38f8241c',
            'bK':'26325d99','bQ':'214d6b50','bN':'d8ce3483','bR':'82b075c8','bB':'7e4b718f','bP':'6dfa15b9'}
# Hauteur de chaque pièce en fraction de la case (comme sur un vrai jeu : le pion est le plus petit).
HAUTEUR = {'K':0.86,'Q':0.84,'B':0.83,'N':0.82,'R':0.76,'P':0.70}
TAILLE, BAS, LARGEUR_MAX = 256, 0.93, 0.88

def charger(code):
    return Image.open(U + FICHIERS[code] + '-image.png').convert('RGBA')

def eclaircir(im):
    """Pion noir -> pion blanc : on remplace chaque gris foncé par le gris clair équivalent."""
    a = np.array(im).astype(float)
    L = a[:, :, :3].mean(2)
    # gris du pion noir  -> gris des pièces blanches
    # contour 39 -> 50, ombre 61 -> 212, corps 77 -> 247, reflet 120 -> 254
    L2 = np.interp(L, [0, 39, 61, 77, 120, 255], [0, 50, 212, 247, 254, 255])
    a[:, :, 0] = a[:, :, 1] = a[:, :, 2] = L2
    return Image.fromarray(a.clip(0, 255).astype('uint8'), 'RGBA')

def cadrer(im, piece):
    """Recadre la pièce puis la pose, centrée, sur une case carrée transparente."""
    im = im.crop(im.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox())
    h = HAUTEUR[piece] * TAILLE
    k = min(h / im.height, LARGEUR_MAX * TAILLE / im.width)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    case = Image.new('RGBA', (TAILLE, TAILLE), (0, 0, 0, 0))
    case.alpha_composite(im, ((TAILLE - im.width) // 2, round(BAS * TAILLE) - im.height))
    return case

images = {c: charger(c) for c in FICHIERS}
images['wP'] = eclaircir(images['bP'])

NOMS = {'P':'pawn','N':'knight','B':'bishop','R':'rook','Q':'queen','K':'king'}
css = ['/* Pièces « perso » : générées par Corentin avec Nano Banana (Gemini) */']
apercu = Image.new('RGBA', (TAILLE * 6, TAILLE * 2), (238, 242, 247, 255))
for i, coul in enumerate('wb'):
    for j, p in enumerate('KQRBNP'):
        case = cadrer(images[coul + p], p)
        case.save(f'{coul}{p}.png')
        apercu.alpha_composite(case.quantize(128, method=Image.FASTOCTREE).convert('RGBA'), (j * TAILLE, i * TAILLE))
        # 128 couleurs suffisent (gris + transparence) : fichier ~10 fois plus léger
        tampon = io.BytesIO(); case.quantize(128, method=Image.FASTOCTREE).save(tampon, 'PNG', optimize=True)
        b64 = base64.b64encode(tampon.getvalue()).decode()
        couleur = 'white' if coul == 'w' else 'black'
        css.append(f".cg-wrap piece.{NOMS[p]}.{couleur},.piece-{coul}{p}{{background-image:url('data:image/png;base64,{b64}')}}")
open('perso.css', 'w').write('\n'.join(css) + '\n')
apercu.save('apercu.png')
print('perso.css', len('\n'.join(css)) // 1024, 'Ko')
