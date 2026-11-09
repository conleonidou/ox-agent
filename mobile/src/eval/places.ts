import { EVIDENCE_KEYS, type EvidenceKey, type PlaceEvidence, type PlaceKind } from '@/core/places/kinds';

/**
 * The place set of the evaluation (docs/place-kinds-design.md, section 8): made-up evidence packs
 * shaped like placeEvidence's, each with the kinds that count as right. They cover Cypriot chains,
 * card codes that name the payment company rather than the shop (the "Coral - Ps54" case from the
 * owner's iPhone, with toy shops nearby and a 47-minute stay), one-off purchases with nothing to go
 * on, shopping streets, Greek names, and places whose `similar` answers carry what the person said
 * before. The packs are fictional; only the shape and the hard cases come from real use.
 *
 * `expected` lists the kinds that are right. A pack that should leave OX unsure expects only
 * 'unsure'; for every other pack, 'unsure' is never wrong-`high`, but it isn't right either.
 */

export type PlaceCase = Readonly<{
  pack: PlaceEvidence;
  expected: readonly (PlaceKind | 'unsure')[];
  /** The name on the sign, when the person would know it; a `knownAs` matching it is counted. */
  knownAs?: string;
}>;

let n = 0;

/** A pack built as placeEvidence builds one: keys in order, no empty lists, the lines by key. */
export function pack(items: Partial<Record<EvidenceKey, readonly string[]>>): PlaceEvidence {
  const keys = EVIDENCE_KEYS.filter((k) => (items[k]?.length ?? 0) > 0);
  const text = keys.flatMap((k) => items[k]!.map((line) => `${k}: ${line}`)).join('\n');
  n += 1;
  return { merchantId: `p-${n}`, keys, items: Object.fromEntries(keys.map((k) => [k, items[k]!])), text };
}

const place = (expected: PlaceCase['expected'], items: Partial<Record<EvidenceKey, readonly string[]>>, knownAs?: string): PlaceCase =>
  knownAs === undefined ? { pack: pack(items), expected } : { pack: pack(items), expected, knownAs };

export const EVAL_PLACES: readonly PlaceCase[] = [
  // Card codes: the payment company's name, not the shop's.
  place(
    ['fuel', 'unsure'],
    {
      name: ['Coral - Ps54'],
      amounts: ['20.00 EUR'],
      times: ['Sat 13:05'],
      stays: ['47 min'],
      nearby: ['BoomToys, store, 25 m', 'Mental Vault, store, 18 m', 'Tiny Legions Miniatures, store, 30 m'],
    },
    'Shell',
  ),
  place(['fuel'], { name: ['Coral - Ps12'], amounts: ['30.00 EUR', '25.00 EUR'], times: ['Tue 07:50', 'Fri 18:20'], stays: ['6 min'], similar: ['Coral - Ps54: petrol station, you said'] }, 'Shell'),
  place(['fuel', 'unsure'], { name: ['ENI - Ps03'], amounts: ['40.00 EUR'], times: ['Mon 08:15'], stays: ['5 min'] }),
  place(['unsure', 'services'], { name: ['JCC*SMARTPAY 0021'], amounts: ['12.60 EUR'], times: ['Wed 12:40'] }),
  place(['unsure'], { name: ['SUMUP *ANDREAS'], amounts: ['15.00 EUR'], times: ['Sun 11:00'] }),
  place(['unsure'], { name: ['SQ *KM TRADING'], amounts: ['8.50 EUR'], times: ['Thu 16:30'] }),
  // Cypriot and international chains, by name.
  place(['fuel'], { name: ['PETROLINA STATION 12'], amounts: ['45.00 EUR', '40.00 EUR'], times: ['Tue 08:10', 'Sat 09:40'], stays: ['6 min'] }),
  place(['fuel'], { name: ['ESSO AGLANTZIA'], amounts: ['35.00 EUR'], times: ['Mon 19:05'], stays: ['4 min'] }),
  place(['fuel'], { name: ['EKO KAIMAKLI'], amounts: ['50.00 EUR'], times: ['Thu 07:30'] }),
  place(['supermarket'], { name: ['ALPHAMEGA ACROPOLIS'], amounts: ['12.40 EUR', '56.10 EUR', '23.75 EUR'], times: ['Sat 10:30', 'Wed 18:45', 'Sat 11:10'], stays: ['35 min', '22 min'] }),
  place(['supermarket'], { name: ['SKLAVENITIS LARNACA'], amounts: ['41.20 EUR'], times: ['Fri 17:55'], stays: ['28 min'] }),
  place(['supermarket'], { name: ['LIDL LIMASSOL'], amounts: ['23.15 EUR', '18.90 EUR'], times: ['Sun 10:20', 'Thu 19:10'] }),
  place(['supermarket'], { name: ['PAPAS HYPERMARKET'], amounts: ['74.35 EUR'], times: ['Sat 12:00'], stays: ['51 min'] }),
  place(['pharmacy'], { name: ['Kypros Savvides Pharmacy'], amounts: ['7.80 EUR'], times: ['Tue 10:15'], stays: ['9 min'] }),
  place(['bakery', 'cafe'], { name: ['Zorbas Hod 1'], amounts: ['2.80 EUR', '3.40 EUR', '4.10 EUR'], times: ['Mon 07:45', 'Wed 07:50', 'Fri 08:00'], stays: ['5 min'] }),
  place(['cafe'], { name: ['Coffee Island Strovolos'], amounts: ['3.20 EUR', '3.20 EUR'], times: ['Mon 08:30', 'Thu 08:35'], stays: ['7 min'] }),
  place(['cafe'], { name: ['COSTA COFFEE MAKARIOU'], amounts: ['4.50 EUR'], times: ['Sat 16:10'], stays: ['40 min'] }),
  place(['restaurant'], { name: ['PIZZA HUT ENGOMI'], amounts: ['24.90 EUR'], times: ['Fri 20:30'], stays: ['55 min'] }),
  place(['restaurant'], { name: ['WOLT CYPRUS'], amounts: ['19.99 EUR', '14.50 EUR'], times: ['Sun 20:10', 'Tue 21:00'] }),
  place(['clothing'], { name: ['ZARA MAKARIOU'], amounts: ['59.90 EUR'], times: ['Sat 17:20'], stays: ['44 min'], nearby: ['Bershka, clothing, 20 m', 'Pull&Bear, clothing, 35 m'] }),
  place(['electronics'], { name: ['STEPHANIS ENGOMI'], amounts: ['129.00 EUR'], times: ['Sat 11:30'], stays: ['25 min'] }),
  place(['electronics'], { name: ['ELECTROLINE STROVOLOS'], amounts: ['24.99 EUR'], times: ['Thu 18:00'] }),
  place(['home'], { name: ['IKEA NICOSIA'], amounts: ['1234.56 EUR'], times: ['Sun 14:00'], stays: ['2 h 10 min'] }),
  place(['home'], { name: ['SUPERHOME CENTER'], amounts: ['31.90 EUR'], times: ['Sat 09:30'], stays: ['20 min'] }),
  place(['parking'], { name: ['SMART PARK NICOSIA'], amounts: ['1.50 EUR', '1.50 EUR', '2.00 EUR'], times: ['Mon 09:00', 'Tue 09:05', 'Wed 08:55'] }),
  place(['transport'], { name: ['CYPRUS PUBLIC TRANSPORT'], amounts: ['2.40 EUR'], times: ['Wed 07:20'] }),
  place(['entertainment'], { name: ['K-CINEPLEX NICOSIA'], amounts: ['18.00 EUR'], times: ['Fri 21:00'], stays: ['2 h 15 min'] }),
  place(['sport'], { name: ['INTERSPORT MALL OF CYPRUS'], amounts: ['64.95 EUR'], times: ['Sat 15:40'], stays: ['30 min'] }),
  place(['services'], { name: ['CYTA SHOP STROVOLOS'], amounts: ['25.00 EUR'], times: ['Mon 12:10'], stays: ['15 min'] }),
  // Greek names.
  place(['pharmacy'], { name: ['ΦΑΡΜΑΚΕΙΟ ΓΕΩΡΓΙΟΥ'], amounts: ['11.20 EUR'], times: ['Thu 18:30'], stays: ['8 min'] }),
  place(['bakery'], { name: ['ΑΡΤΟΠΟΙΕΙΟ Ο ΠΑΝΙΚΟΣ'], amounts: ['3.60 EUR', '2.90 EUR'], times: ['Sat 08:20', 'Sun 09:00'] }),
  place(['restaurant'], { name: ['ΤΑΒΕΡΝΑ Ο ΠΑΝΑΓΙΩΤΗΣ'], amounts: ['46.00 EUR'], times: ['Sun 14:30'], stays: ['1 h 40 min'] }),
  place(['beauty'], { name: ['ΚΟΜΜΩΤΗΡΙΟ ΕΛΕΝΗ'], amounts: ['35.00 EUR'], times: ['Sat 10:00'], stays: ['1 h 5 min'] }),
  place(['cafe'], { name: ['ΚΑΦΕΤΕΡΙΑ ΤΟ ΣΤΕΚΙ'], amounts: ['4.00 EUR'], times: ['Tue 17:30'], stays: ['50 min'] }),
  // Shopping streets: long stays among shops, a name that says nothing.
  place(['unsure', 'clothing'], { name: ['LEDRAS 112 LTD'], amounts: ['39.00 EUR'], times: ['Sat 12:20'], stays: ['1 h 20 min'], nearby: ['Mango, clothing, 15 m', 'Starbucks, cafe, 22 m', 'Public, electronics, 40 m'] }),
  place(['unsure'], { name: ['MAKARIOU AVE SHOP 7'], amounts: ['12.00 EUR'], times: ['Sat 18:05'], stays: ['58 min'], nearby: ['Zara, clothing, 18 m', 'Coffee Island, cafe, 25 m', 'Sephora, beauty, 30 m'] }),
  // One-off purchases with names that could be anything.
  place(['unsure'], { name: ['G. CHRISTOU LTD'], amounts: ['60.00 EUR'], times: ['Wed 11:45'] }),
  place(['unsure'], { name: ['ANDREOU & SONS'], amounts: ['17.30 EUR'], times: ['Mon 15:20'] }),
  // The person's own answers in `similar`.
  place(['pharmacy'], { name: ['Kypros Pharmacy 2'], amounts: ['9.40 EUR'], times: ['Fri 18:50'], similar: ['Kypros Savvides Pharmacy: pharmacy, you said'] }),
  place(['health'], { name: ['DR M. IOANNOU'], amounts: ['50.00 EUR'], times: ['Tue 16:00'], stays: ['35 min'], similar: ['DR A. PETROU: health practice, you said'] }),
  place(['education', 'unsure'], { name: ['UCY BOOKSTORE'], amounts: ['22.00 EUR'], times: ['Mon 11:10'], landmark: ['near University of Cyprus'] }),
  place(['bar', 'restaurant'], { name: ['LOST & FOUND DRINKERY'], amounts: ['16.00 EUR', '24.50 EUR'], times: ['Fri 23:10', 'Sat 22:40'], stays: ['1 h 50 min'] }),
];
