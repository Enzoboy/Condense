// Aus dem Dateinamen: Paket, Texturart und Richtung des Grünkanals.
const RES = /[_\-. ]*(?:[_\-. ](?:\d+k|\d+x\d+|8bit|16bit|gl|dx|opengl|directx|png|jpg)|(?<=[a-z])(?:GL|DX))$/i;
const WORDS =
  'base[_\\- ]?colou?r|albedo|diffuse|diff|colou?r|col|bc|normal[_\\- ]?map|normals?|nrml?|nor|roughness|rough|rgh|glossiness|gloss|smoothness|smooth|metal(?:lic|ness|l?ic[_\\- ]?smoothness)?|mtl|ambient[_\\- ]?occlusion|occlusion|ao|occlusion[_\\- ]?rough(?:ness)?[_\\- ]?metal(?:lic|ness)?|metal(?:lic|ness)?[_\\- ]?rough(?:ness)?|rough(?:ness)?[_\\- ]?metal(?:lic|ness)?|height(?:[_\\- ]?map)?|displacement|disp|bump|orm|arm|rma|mra|mask[_\\- ]?map|mask|opacity|alpha|emissive|emission|specular|spec';
const TAIL = new RegExp('(?:^|[_\\-. ])(?:' + WORDS + '|[dnrmha])$', 'i');
const CAMEL =
  /(?:OcclusionRoughnessMetallic|MetallicRoughness|RoughnessMetallic|MetallicSmoothness|MaskMap|ORM|BaseColou?r|Albedo|Diffuse|Colou?r|Normal|Roughness|Glossiness|Gloss|Smoothness|Metallic|Metalness|AmbientOcclusion|Occlusion|AO|Height|Displacement)$/;

const stem = (file) => file.replace(/\.\w+$/, '');
const bare = (n) => {
  while (RES.test(n) && n.replace(RES, '')) n = n.replace(RES, '');
  return n;
};

/** Name des Pakets. Heißt eine Datei nur "normal.png", zählt der Ordner. */
export function packName(file, folder) {
  const n = bare(stem(file)),
    m = TAIL.test(n) ? n.replace(TAIL, '') : n.replace(CAMEL, '');
  return m === n ? n : bare(m).replace(/[_\-. ]+$/, '') || folder || n;
}

const RULES = [
  ['normal', /normal|nrml?|[_\-. ]nor$|^nor$|[_\-. ]n$/g],
  ['rough', /rough|rgh|[_\-. ]r$/g],
  ['gloss', /gloss|smooth/g],
  ['metal', /metal|mtl|[_\-. ]m$/g],
  ['ao', /[_\-. ]ao(?![a-z])|^ao(?![a-z])|occl|ambient/g],
  ['height', /height|disp|bump|[_\-. ]h$/g],
  ['color', /base.?colou?r|albedo|diff|colou?r|[_\-. ]col$|[_\-. ]bc$|[_\-. ]d$|[_\-. ]a$/g],
  ['other', /[_\-. ](?:orm|arm|rma|mask|mask.?map|opacity|alpha|emissive|emission|specular|spec)$/g],
];
// Schon gepackte Texturen. Ihre Belegung steht in model.js unter LAY
const PACKED = [
  ['orm', /(?:occlusion|ao)[_\-. ]?rough(?:ness)?[_\-. ]?metal\w*$|(?:^|[_\-. ])(?:orm|arm)$/],
  ['rma', /(?:^|[_\-. ])rma$/],
  ['mra', /(?:^|[_\-. ])mra$/],
  ['mask', /mask[_\-. ]?map$/],
  ['ms', /metal(?:lic|ness)?[_\-. ]?smooth(?:ness)?$/],
  ['mr', /metal(?:lic|ness)?[_\-. ]?rough(?:ness)?$|rough(?:ness)?[_\-. ]?metal(?:lic|ness)?$/],
];
/** Texturart. Das letzte Kennwort im Namen zählt. */
export function guess(file) {
  const n = bare(stem(file)).replace(/AO$/, '_ao').toLowerCase();
  const pack = PACKED.find((p) =>
    p[1].test(
      bare(stem(file))
        .replace(/([a-z])ORM$/, '$1_orm')
        .toLowerCase(),
    ),
  );
  if (pack) return pack[0];
  let best = 'other',
    at = -1;
  for (const [kind, rule] of RULES)
    for (const m of n.matchAll(rule))
      if (m.index > at) {
        at = m.index;
        best = kind;
      }
  return best;
}
export const guessDir = (file) => (/(?:^|[_\-. ]|normal|nor)(?:dx|directx)(?:[_\-. ]|$)/i.test(stem(file)) ? 'dx' : 'gl');
