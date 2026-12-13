// Fixed lists: categories, the quick-add chips for first-run setup, colours and usual places.
const CATS = [
  { id: 'clothes', name: 'Clothes', icon: 'shirt', unit: 'items', place: 'Bedroom closet', q: 'What clothes do you have?', hint: 'Tap + for each one. Rough counts are fine; you can add photos and details later.',
    subs: ['T-shirts', 'Shirts', 'Polos', 'Sweaters', 'Hoodies', 'Jackets', 'Coats', 'Jeans', 'Trousers', 'Shorts', 'Dresses', 'Skirts', 'Suits', 'Activewear', 'Pajamas', 'Socks', 'Underwear', 'Hats', 'Scarves', 'Belts', 'Ties'] },
  { id: 'shoes', name: 'Shoes', icon: 'shoe', unit: 'pairs', place: 'Entry rack', q: 'What shoes do you have?', hint: 'Tap + for each pair.',
    subs: ['Sneakers', 'Running shoes', 'Boots', 'Dress shoes', 'Loafers', 'Sandals', 'Slippers', 'Heels', 'Flats', 'Flip-flops'] },
  { id: 'house', name: 'House', icon: 'sofa', unit: 'items', place: 'Living room', q: 'What do you have around the house?', hint: 'First tap the rooms you have, then count the things worth keeping track of.',
    subs: ['Sofas', 'Beds', 'Tables', 'Chairs', 'Lamps', 'TVs', 'Rugs', 'Mirrors', 'Towels', 'Bedsheets', 'Pillows', 'Blankets', 'Pots & pans', 'Plates', 'Glasses', 'Cutlery', 'Small appliances', 'Tools', 'Vacuum', 'Iron', 'Decor', 'Plants'] },
  { id: 'pantry', name: 'Pantry', icon: 'basket', unit: 'items', place: 'Pantry shelf', q: 'What groceries and supplies do you keep?', hint: 'Tap + to set how many you have right now. The app will tell you when they run low.',
    subs: ['Milk', 'Eggs', 'Bread', 'Butter', 'Cheese', 'Yogurt', 'Rice', 'Pasta', 'Flour', 'Sugar', 'Salt', 'Cooking oil', 'Coffee', 'Tea', 'Cereal', 'Canned beans', 'Fruit', 'Vegetables', 'Frozen meals', 'Dish soap', 'Laundry detergent', 'Paper towels', 'Toilet paper', 'Trash bags'] },
  { id: 'everyday', name: 'Everyday', icon: 'bag', unit: 'items', place: 'Desk drawer', q: 'What everyday things do you carry or use?', hint: 'Bags, tech, keys and the small things you look for.',
    subs: ['Phone', 'Laptop', 'Tablet', 'Headphones', 'Chargers', 'Wallet', 'Keys', 'Backpacks', 'Handbags', 'Watches', 'Sunglasses', 'Jewelry', 'Umbrellas', 'Water bottles', 'Medicines', 'Glasses'] },
];
const CAT = Object.fromEntries(CATS.map((c) => [c.id, c]));
const ROOMS = ['Living room', 'Bedroom', 'Kids room', 'Kitchen', 'Dining room', 'Bathroom', 'Office', 'Garage', 'Laundry', 'Basement', 'Attic', 'Hall closet'];

// Where things usually go, so setup-made items have a sensible place.
const PLACE_FOR = {
  Milk: 'Fridge', Eggs: 'Fridge', Butter: 'Fridge', Cheese: 'Fridge', Yogurt: 'Fridge', Vegetables: 'Fridge', 'Frozen meals': 'Freezer', Fruit: 'Counter', Bread: 'Counter',
  'Dish soap': 'Under the sink', 'Laundry detergent': 'Laundry', 'Paper towels': 'Kitchen', 'Toilet paper': 'Bathroom', 'Trash bags': 'Under the sink',
  'Pots & pans': 'Kitchen', Plates: 'Kitchen', Glasses: 'Kitchen', Cutlery: 'Kitchen', 'Small appliances': 'Kitchen', Beds: 'Bedroom', Bedsheets: 'Bedroom', Pillows: 'Bedroom', Blankets: 'Bedroom', Towels: 'Bathroom', Tools: 'Garage', Vacuum: 'Hall closet', Iron: 'Laundry',
  Sofas: 'Living room', TVs: 'Living room', Rugs: 'Living room', Coats: 'Hall closet', Jackets: 'Hall closet', Socks: 'Dresser', Underwear: 'Dresser', Pajamas: 'Dresser',
  Phone: 'With me', Wallet: 'With me', Keys: 'Key hook', Medicines: 'Bathroom cabinet', Umbrellas: 'Hall closet',
};
// Pantry things are counted in packs/bottles; this is how many people usually like to keep.
const KEEP = { Milk: 2, Eggs: 12, Bread: 1, 'Toilet paper': 6, 'Paper towels': 2 };

const COLORS = {
  Black: '#111111', White: '#F7F7F5', Grey: '#8E8E93', Charcoal: '#36363A', Silver: '#C5C7CC', Navy: '#1D2B4F', Blue: '#2E5FB0', 'Light blue': '#9CC1E6', Indigo: '#2D3B7A', Teal: '#1F7A7A',
  Green: '#3C7A45', Olive: '#6B6B2E', Sage: '#9DB39A', Yellow: '#E8C547', Gold: '#C9A23F', Orange: '#E07A2E', Red: '#C0392B', Burgundy: '#6E1E2E', Pink: '#E79AB4', Purple: '#6B4C9A',
  Brown: '#6E4B32', Tan: '#C9A57A', Beige: '#E3D5B8', Cream: '#F3EBD8', Multicolor: 'conic-gradient(#e74c3c,#f1c40f,#2ecc71,#3498db,#9b59b6,#e74c3c)',
};
// Turns "Midnight Navy/White" or "BLACK" into one of the colour names above when it can.
function normColor(s) {
  s = String(s || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  const names = Object.keys(COLORS).sort((a, b) => b.length - a.length);
  const exact = names.find((n) => n.toLowerCase() === low);
  if (exact) return exact;
  const hits = names.filter((n) => new RegExp(`\\b${n.toLowerCase()}\\b`).test(low));
  const syn = [['gray', 'Grey'], ['khaki', 'Tan'], ['camel', 'Tan'], ['maroon', 'Burgundy'], ['wine', 'Burgundy'], ['ivory', 'Cream'], ['off-white', 'Cream'], ['sail', 'Cream'], ['denim', 'Blue'], ['royal', 'Blue'], ['sky', 'Light blue'], ['forest', 'Green'], ['khaki', 'Olive'], ['rose', 'Pink'], ['lilac', 'Purple'], ['violet', 'Purple'], ['chocolate', 'Brown'], ['coffee', 'Brown'], ['sand', 'Beige'], ['oatmeal', 'Beige'], ['anthracite', 'Charcoal'], ['graphite', 'Charcoal']];
  for (const [w, n] of syn) if (low.includes(w)) hits.push(n);
  if (hits.length === 1 || (hits.length > 1 && /\//.test(s) === false)) return hits[0];
  if (hits.length > 1) return hits[0];
  return s.length <= 24 ? s.replace(/\b\w/g, (c) => c.toUpperCase()) : s.slice(0, 24);
}
const swatch = (name) => COLORS[name] || '#D6D6DA';

// Rough category guess from a product name (used when a link has no category of its own).
const GUESS = [
  ['shoes', /\b(sneaker|shoe|boot|sandal|slipper|loafer|heel|flip.?flop|trainer|clog|air force|air max|jordan|cleat)s?\b/i],
  ['clothes', /\b(shirt|t-shirt|tee|polo|sweater|hoodie|sweatshirt|jacket|coat|jean|trouser|pant|short|dress|skirt|suit|legging|sock|underwear|pajama|hat|cap|scarf|belt|tie|blazer|cardigan|vest|jogger)s?\b/i],
  ['pantry', /\b(milk|egg|bread|butter|cheese|yogurt|rice|pasta|flour|sugar|salt|oil|coffee|tea|cereal|beans|snack|sauce|spice|detergent|soap|paper towel|toilet paper|trash bag|cleaner|shampoo|toothpaste)s?\b/i],
  ['everyday', /\b(phone|iphone|galaxy|laptop|macbook|tablet|ipad|headphone|earbud|airpod|charger|cable|wallet|key|backpack|bag|purse|watch|sunglass|jewel|ring|necklace|umbrella|bottle|tumbler)s?\b/i],
  ['house', /\b(sofa|couch|bed|table|chair|lamp|tv|television|rug|mirror|towel|sheet|pillow|blanket|pan|pot|plate|glass|mug|cutlery|knife|blender|toaster|kettle|vacuum|drill|tool|iron|decor|vase|plant|shelf|desk)s?\b/i],
];
function guessCat(text) {
  for (const [cat, re] of GUESS) if (re.test(text || '')) return cat;
  return '';
}
function guessSub(cat, text) {
  const c = CAT[cat]; if (!c) return '';
  const t = String(text || '').toLowerCase();
  if (cat === 'shoes' && /air force|air max|dunk|jordan|samba|gazelle|chuck|vans|sneaker|trainer|new balance/.test(t)) return /running|pegasus|vomero|ultraboost/.test(t) ? 'Running shoes' : 'Sneakers';
  const stem = (s) => s.toLowerCase().replace(/ & .*/, '').replace(/(es|s)$/, '');
  return c.subs.find((s) => t.includes(stem(s))) || '';
}
