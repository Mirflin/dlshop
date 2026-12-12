import { MODULE_ID } from "./config.mjs";

/* -------------------------------------------- */
/*  Shop records                                */
/* -------------------------------------------- */

/**
 * @typedef ShopWare      An item the shop sells.
 * @property {string} id
 * @property {string} name
 * @property {string} img
 * @property {string} type
 * @property {string} sourceUuid  The item it was copied from.
 * @property {number} price       In the smallest coin.
 * @property {number} quantity    Units in stock (ignored when infinite).
 * @property {boolean} infinite
 * @property {boolean} enabled     Disabled wares are hidden from customers.
 * @property {string} badge       Short label shown on the ware, e.g. "NEW".
 * @property {string} rank        Item grade shown on the ware, e.g. "S".
 * @property {string} minLevel    The merchant level (its id) the ware opens at; "" for everyone.
 * @property {Record<string, number>} prices  Exact prices at some levels (level id -> price); the
 *                                rest is the base price with the level's discount.
 * @property {object} data        Item source data used to create the purchased item.
 *
 * @typedef ShopWant      An item the shop is willing to buy (matched by name).
 * @property {string} id
 * @property {string} name
 * @property {string} img
 * @property {number} price       In the smallest coin.
 *
 * @typedef ShopLevel     A merchant level: how well the shopkeeper knows the customer. Lowest first.
 * @property {string} id
 * @property {string} name        "Stranger", "Regular", "Friend"...
 * @property {number} discount    Percent off every ware's base price (negative: a markup).
 * @property {number} sellBonus   Percent more the shop pays for what it buys.
 *
 * @typedef ShopStanding  Who is at which level (level ids).
 * @property {string} default     Everyone not set otherwise; "" for the first level.
 * @property {Record<string, string>} actors  Actor id -> level id; wins over the groups.
 * @property {Record<string, string>} groups  DogmaLiter group id -> level id; the highest of the
 *                                customer's groups counts.
 */

/** Default values for a new shop. */
export function defaultShop() {
  return {
    id: foundry.utils.randomID(),
    name: game.i18n.localize("DLSHOP.NewShop"),
    subtitle: "",
    slogan: "",
    description: "",
    actorId: "",
    background: "",
    music: "",
    greeting: "",
    volume: 0.5,
    range: 2,
    open: true,
    // Real-time opening hours ("HH:MM", the viewer's clock); off by default.
    hours: {enabled: false, from: "09:00", to: "18:00"},
    buyBack: true,
    // Show customers a phrase ("A few left") instead of the exact stock count.
    vagueStock: false,
    sellRatio: 0.5,
    // Merchant levels (none: every customer is treated alike).
    levels: [],
    standing: {default: "", actors: {}, groups: {}},
    // Customers see the wares of higher levels, locked, with the level they need.
    showLocked: true,
    wares: [],
    wants: []
  };
}

/** Fill in fields added in later versions. */
function normalize(stored) {
  const shop = foundry.utils.mergeObject(defaultShop(), stored);
  shop.wares = shop.wares.map(w => ({
    badge: "", rank: "", enabled: true, sourceUuid: "", minLevel: "", ...w,
    prices: (w.prices && (typeof w.prices === "object")) ? w.prices : {},
    infinite: w.infinite ?? (w.quantity < 0),
    quantity: Math.max(0, Number(w.quantity) || 0)
  }));
  shop.levels = (Array.isArray(shop.levels) ? shop.levels : []).filter(l => l?.id).map(l => ({
    id: l.id,
    name: String(l.name ?? ""),
    discount: Math.clamp(Number(l.discount) || 0, -1000, 100),
    sellBonus: Math.clamp(Number(l.sellBonus) || 0, -100, 1000)
  }));
  const standing = shop.standing ?? {};
  shop.standing = {
    default: String(standing.default ?? ""),
    actors: (standing.actors && (typeof standing.actors === "object")) ? standing.actors : {},
    groups: (standing.groups && (typeof standing.groups === "object")) ? standing.groups : {}
  };
  return shop;
}

/* -------------------------------------------- */
/*  Merchant levels                             */
/* -------------------------------------------- */

/** A level's name, or "Level 2" when it has none. */
export function levelName(shop, level) {
  const index = shop.levels.indexOf(level);
  return level?.name?.trim() || game.i18n.format("DLSHOP.Levels.Numbered", {n: index + 1});
}

/** Where a level (by id) stands: 0 for the first; -1 for none or one that is gone. */
export function levelIndex(shop, levelId) {
  return shop.levels.findIndex(l => l.id === levelId);
}

/**
 * The DogmaLiter groups of characters ({id, name, actorIds}), when the world runs that system;
 * none otherwise.
 */
export function actorGroups() {
  try {
    return game.dogmaliter?.groups?.getGroups?.() ?? [];
  }
  catch {
    return [];
  }
}

/**
 * The level a customer has with a shop: set for the actor itself, else the highest of its groups',
 * else the shop's default, else the first. Null for a shop without levels.
 * @param {object} shop
 * @param {Actor|null} actor
 * @returns {{index: number, level: ShopLevel, name: string, source: "actor"|"group"|"default"}|null}
 */
export function customerLevel(shop, actor) {
  if ( !shop.levels.length ) return null;
  const make = (index, source) => ({index, level: shop.levels[index], name: levelName(shop, shop.levels[index]), source});
  const id = actor?.id;
  const own = id ? levelIndex(shop, shop.standing.actors[id]) : -1;
  if ( own >= 0 ) return make(own, "actor");
  const fromGroups = actorGroups()
    .filter(g => id && (g.actorIds ?? []).includes(id))
    .map(g => levelIndex(shop, shop.standing.groups[g.id]))
    .filter(i => i >= 0);
  if ( fromGroups.length ) return make(Math.max(...fromGroups), "group");
  return make(Math.max(0, levelIndex(shop, shop.standing.default)), "default");
}

/** Is a ware open at this level? (A shop without levels: always.) */
export function wareUnlocked(shop, ware, standing) {
  if ( !standing || !ware.minLevel ) return true;
  const needed = levelIndex(shop, ware.minLevel);
  return (needed < 0) || (standing.index >= needed);
}

/** The level a locked ware needs, or null. */
export function wareNeeds(shop, ware) {
  const index = levelIndex(shop, ware.minLevel);
  return index >= 0 ? shop.levels[index] : null;
}

/** What one unit of a ware costs at a level: its exact price there, or the base price less the level's discount. */
export function warePrice(shop, ware, standing) {
  if ( !standing ) return ware.price;
  const exact = ware.prices?.[standing.level.id];
  if ( Number.isFinite(Number(exact)) && (exact !== "") && (exact !== null) ) return Math.max(0, Math.floor(Number(exact)));
  return Math.max(0, Math.round(ware.price * (100 - standing.level.discount) / 100));
}

/* -------------------------------------------- */
/*  Opening hours                               */
/* -------------------------------------------- */

const toMinutes = time => {
  const [h, m] = String(time ?? "").split(":").map(Number);
  return ((h || 0) * 60) + (m || 0);
};

/** Are the shop's opening hours limited, and is `now` outside them? */
export function isOutsideHours(shop, now=new Date()) {
  const hours = shop.hours;
  if ( !hours?.enabled ) return false;
  const from = toMinutes(hours.from);
  const to = toMinutes(hours.to);
  if ( from === to ) return false;
  const current = (now.getHours() * 60) + now.getMinutes();
  // A range like 22:00–02:00 runs past midnight.
  const inside = from < to ? ((current >= from) && (current < to)) : ((current >= from) || (current < to));
  return !inside;
}

/** Can customers trade with the shop right now? */
export function isOpenNow(shop, now=new Date()) {
  return !!shop.open && !isOutsideHours(shop, now);
}

/* -------------------------------------------- */
/*  Stock wording                               */
/* -------------------------------------------- */

/** Smallest stock count for each phrase, largest first. */
const STOCK_WORDS = [[20, "Plenty"], [10, "Decent"], [5, "Some"], [2, "Few"], [1, "One"]];

/** The phrase key (under DLSHOP.StockWords) describing a stock count without giving the number. */
export function stockWordKey(quantity) {
  return STOCK_WORDS.find(([min]) => quantity >= min)?.[1] ?? "None";
}

/** @returns {Record<string, object>} All shops keyed by id. */
export function getShops() {
  const shops = foundry.utils.deepClone(game.settings.get(MODULE_ID, "shops") ?? {});
  for ( const [id, shop] of Object.entries(shops) ) shops[id] = normalize(shop);
  return shops;
}

export function getShop(id) {
  return getShops()[id] ?? null;
}

/** Find the shop run by a given (base) actor id. */
export function getShopForActor(actorId) {
  if ( !actorId ) return null;
  return Object.values(getShops()).find(s => s.actorId === actorId) ?? null;
}

let saving = Promise.resolve();

/**
 * Load a shop, change it and save it. Edits are queued so quick successive changes can't overwrite
 * each other. Return false from `fn` to skip saving.
 * @param {string} id
 * @param {(shop: object) => (boolean|void|Promise<boolean|void>)} fn
 * @returns {Promise<object|null>} The updated shop.
 */
export function updateShop(id, fn) {
  const run = saving.then(async () => {
    const shop = getShop(id);
    if ( !shop ) return null;
    if ( (await fn(shop)) !== false ) await saveShop(shop);
    return shop;
  });
  saving = run.catch(err => console.error(`${MODULE_ID} | Failed to save shop`, err));
  return run;
}

export async function saveShop(shop) {
  const shops = getShops();
  shops[shop.id] = shop;
  return game.settings.set(MODULE_ID, "shops", shops);
}

export async function deleteShop(id) {
  const shops = getShops();
  delete shops[id];
  return game.settings.set(MODULE_ID, "shops", shops);
}

/* -------------------------------------------- */
/*  Item quantities                             */
/* -------------------------------------------- */

const QUANTITY = "system.quantity";

/** Does this item (or item source) track a stack quantity? */
function hasQuantity(itemOrData) {
  return foundry.utils.getProperty(itemOrData, QUANTITY) !== undefined;
}

export function getQuantity(item) {
  if ( !hasQuantity(item) ) return 1;
  return Number(foundry.utils.getProperty(item, QUANTITY)) || 0;
}

/** Give an actor `qty` copies of an item, stacking onto an existing item with the same name when possible. */
export async function giveItem(actor, data, qty) {
  const path = QUANTITY;
  if ( hasQuantity(data) ) {
    const existing = actor.items.find(i => (i.name === data.name) && (i.type === data.type) && hasQuantity(i));
    if ( existing ) return existing.update({[path]: getQuantity(existing) + qty});
    const created = foundry.utils.deepClone(data);
    foundry.utils.setProperty(created, path, qty);
    return actor.createEmbeddedDocuments("Item", [created]);
  }
  return actor.createEmbeddedDocuments("Item", Array.from({length: qty}, () => foundry.utils.deepClone(data)));
}

/** Remove `qty` units of an owned item. */
export async function takeItem(item, qty) {
  const remaining = getQuantity(item) - qty;
  if ( hasQuantity(item) && (remaining > 0) ) return item.update({[QUANTITY]: remaining});
  return item.delete();
}

/** Item source data suitable for storing in a shop. */
export function itemSnapshot(item) {
  const data = item.toObject();
  delete data._id;
  delete data.folder;
  delete data.sort;
  delete data.ownership;
  foundry.utils.setProperty(data, "_stats.compendiumSource", item.uuid.startsWith("Compendium.") ? item.uuid : null);
  return data;
}

/* -------------------------------------------- */
/*  Pricing                                     */
/* -------------------------------------------- */

const norm = s => String(s ?? "").trim().toLowerCase();

/**
 * What will this shop pay for one unit of the given owned item? Returns null if it won't buy it.
 * At a merchant level (`standing`), the level's sell bonus is added.
 */
export function sellPrice(shop, item, standing=null) {
  const bonus = price => (standing ? Math.max(0, Math.floor(price * (100 + standing.level.sellBonus) / 100)) : price);
  const want = shop.wants.find(w => norm(w.name) === norm(item.name));
  if ( want ) return bonus(want.price);
  if ( shop.buyBack ) {
    const ware = shop.wares.find(w => norm(w.name) === norm(item.name));
    if ( ware ) return bonus(Math.floor(ware.price * shop.sellRatio));
  }
  return null;
}

export function findWareByName(shop, name) {
  return shop.wares.find(w => norm(w.name) === norm(name));
}
