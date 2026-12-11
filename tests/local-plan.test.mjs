import assert from "node:assert/strict";
import test from "node:test";
import { getCompositionTargets, getDishCategory, makeLocalPlan } from "../app/local-plan.ts";

const dish = (name, tags = [], extra = {}) => ({ name, note: "", tags, ...extra });
const defaults = { groups: {}, excluded: [], states: {}, mode: "quick", cuisine: "不限菜系", dishCount: 3, previous: [] };
function plan(options) {
  return makeLocalPlan({ ...defaults, ...options });
}
function seeded(seed) {
  let value = seed;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
}
const names = result => result.dishes.map(item => item.name).sort();

test("random menus always respect category and individual exclusions without duplicates", () => {
  const recipes = [dish("鱼", ["鲈鱼"]), dish("蛋", ["鸡蛋"]), dish("饭", [], { staple: "米饭类" }),
    dish("菜一"), dish("菜二"), dish("菜三"), dish("菜四")];
  const random = seeded(19);
  for (let i = 0; i < 300; i++) {
    const result = plan({ recipes, groups: { 鱼虾蟹: ["鲈鱼"] }, excluded: ["鱼虾蟹", "米饭类"],
      states: { 鸡蛋: "blocked", 鲈鱼: "liked" }, random });
    assert.equal(result.dishes.length, 3);
    assert.equal(new Set(names(result)).size, 3);
    assert.ok(names(result).every(name => name.startsWith("菜")));
  }
});

test("quick mode fills only after its preferred tier; detailed mode stays strict", () => {
  const recipes = [dish("日一", [], { cuisines: ["日料"] }), dish("日二", [], { cuisines: ["日料"] }), dish("中一"), dish("中二")];
  const quick = plan({ recipes, cuisine: "日料", random: () => 0 });
  assert.ok(quick.dishes.some(item => item.name === "日一") && quick.dishes.some(item => item.name === "日二"));
  assert.match(quick.notice, /菜品不足/);
  const detailed = plan({ recipes, cuisine: "日料", mode: "detailed", random: () => 0 });
  assert.deepEqual(names(detailed), ["日一", "日二"]);
  assert.match(detailed.notice, /少于目标/);
  assert.match(detailed.notice, /只有这一组/);
  const conflict = plan({ recipes, cuisine: "日料", excluded: ["日料"], mode: "detailed" });
  assert.deepEqual(names(conflict), ["中一", "中二"]);
  assert.match(conflict.notice, /排除项/);
});

test("a repeated menu changes a dish within the same tier even with fixed random input", () => {
  const recipes = [dish("日一", [], { cuisines: ["日料"] }), dish("中一"), dish("中二"), dish("中三")];
  const first = plan({ recipes, cuisine: "日料", random: () => 0 });
  const second = plan({ recipes, cuisine: "日料", previous: names(first), random: () => 0 });
  assert.notDeepEqual(names(first), names(second));
  assert.ok(second.dishes.some(item => item.name === "日一"));
  assert.equal(second.dishes.length, 3);
  assert.equal(new Set(names(second)).size, 3);
});

test("previous menu comparison ignores order and changes consecutive menus", () => {
  const recipes = [dish("一"), dish("二"), dish("三"), dish("四"), dish("五")];
  let previous = ["三", "二", "一"];
  for (let i = 0; i < 100; i++) {
    const result = plan({ recipes, previous, random: () => 0 });
    assert.notDeepEqual(names(result), [...previous].sort());
    previous = names(result);
  }
});

test("a fully consumed preferred tier cannot be replaced with a nonpreferred dish", () => {
  const recipes = [dish("日一", [], { cuisines: ["日料"] }), dish("日二", [], { cuisines: ["日料"] }), dish("中一")];
  const result = plan({ recipes, cuisine: "日料", dishCount: 2, previous: ["日一", "日二"] });
  assert.deepEqual(names(result), ["日一", "日二"]);
  assert.match(result.notice, /只有这一组/);
});

test("insufficient candidates are returned with a notice and empty candidates fail", () => {
  const recipes = [dish("唯一", ["鸡蛋"])];
  const result = plan({ recipes, previous: ["唯一"] });
  assert.deepEqual(names(result), ["唯一"]);
  assert.match(result.notice, /少于目标/);
  assert.match(result.notice, /只有这一组/);
  assert.throws(() => plan({ recipes, states: { 鸡蛋: "blocked" } }), /没有符合条件/);
});

test("seeded repeated draws reflect 1:3:5 capped preference weights", () => {
  const recipes = [dish("普通"), dish("一偏爱", ["蛋"]), dish("二偏爱", ["蛋", "菜"]), dish("三偏爱", ["蛋", "菜", "豆"])];
  const counts = Object.fromEntries(recipes.map(item => [item.name, 0]));
  const random = seeded(20261201);
  for (let i = 0; i < 14000; i++) {
    const result = plan({ recipes, dishCount: 1, states: { 蛋: "liked", 菜: "liked", 豆: "liked" }, random });
    counts[result.dishes[0].name]++;
  }
  for (const [name, expected] of [["普通", 1000], ["一偏爱", 3000], ["二偏爱", 5000], ["三偏爱", 5000]]) {
    assert.ok(Math.abs(counts[name] - expected) < 250, `${name}: ${counts[name]}`);
  }
});

test("previous dishes receive a quarter of their original draw weight", () => {
  const recipes = [dish("上一桌"), dish("新菜")];
  const random = seeded(73);
  let repeats = 0;
  for (let i = 0; i < 10000; i++) {
    // Different menu sizes avoid triggering the whole-menu replacement rule.
    const result = plan({ recipes, dishCount: 1, previous: ["上一桌", "已排除"], random });
    repeats += Number(result.dishes[0].name === "上一桌");
  }
  assert.ok(repeats > 1800 && repeats < 2200, `Repeated dish frequency: ${repeats}`);
});

const categoryGroups = { 畜肉类: ["牛肉"], 家禽肉: ["鸡肉"], 肉脏类: ["猪肝"], 鱼虾蟹: ["虾"], 贝类水产: ["花甲"], 蛋类: ["鸡蛋"] };
const mixedRecipes = [
  ...Array.from({ length: 9 }, (_, i) => dish(`荤${i}`, ["牛肉"], { cuisines: [i < 3 ? "日料" : "中餐"] })),
  ...Array.from({ length: 9 }, (_, i) => dish(`素${i}`, ["豆腐"], { cuisines: [i < 3 ? "日料" : "中餐"] })),
  dish("蛋菜", ["鸡蛋"]), dish("奶菜", ["奶酪"])
];

test("classification puts mixed meat dishes first and keeps eggs and dairy out of vegan dishes", () => {
  for (const tag of ["牛肉", "鸡肉", "猪肝", "虾", "花甲"]) {
    assert.equal(getDishCategory(dish("混合", ["豆腐", "鸡蛋", tag]), categoryGroups), "荤菜");
  }
  assert.equal(getDishCategory(dish("蛋", ["鸡蛋"]), categoryGroups), "蛋奶菜");
  assert.equal(getDishCategory(dish("奶", ["黄油"]), categoryGroups), "蛋奶菜");
  assert.equal(getDishCategory(dish("豆腐", ["豆腐"]), categoryGroups), "素菜");
});

test("all four compositions meet their targets and sort by category over repeated random draws", () => {
  const random = seeded(1211);
  for (const composition of ["均衡", "偏荤", "偏素", "全素"]) {
    for (let dishCount = 2; dishCount <= 8; dishCount++) {
      // Assert the specified rounding policy independently of the planner.
      const meat = composition === "全素" ? 0 : composition === "偏荤" ? Math.ceil(dishCount * 2 / 3)
        : composition === "偏素" ? Math.floor(dishCount / 3) : Math.ceil(dishCount / 2);
      assert.deepEqual(getCompositionTargets(composition, dishCount), { meat, nonMeat: dishCount - meat });
      let previous = [];
      for (let i = 0; i < 40; i++) {
        const result = plan({ recipes: mixedRecipes, groups: categoryGroups, composition, dishCount, previous, random });
        const categories = result.dishes.map(item => getDishCategory(item, categoryGroups));
        assert.equal(result.dishes.length, dishCount);
        assert.equal(categories.filter(category => category === "荤菜").length, meat);
        assert.equal(new Set(names(result)).size, dishCount);
        if (composition === "全素") assert.ok(categories.every(category => category === "素菜"));
        const ranks = categories.map(category => ["荤菜", "蛋奶菜", "素菜"].indexOf(category));
        assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
        assert.notDeepEqual(names(result), previous);
        previous = names(result);
      }
    }
  }
});

test("category quotas precede cuisine tendency, while detailed mode stays strict", () => {
  const recipes = [dish("日荤一", ["牛肉"], { cuisines: ["日料"] }), dish("日荤二", ["鸡肉"], { cuisines: ["日料"] }), dish("中素", ["豆腐"])];
  const options = { recipes, groups: categoryGroups, composition: "均衡", cuisine: "日料", dishCount: 2, random: () => 0 };
  const quick = plan(options);
  assert.deepEqual(names(quick), ["中素", "日荤一"]);
  assert.match(quick.notice, /菜品不足/);
  const detailed = plan({ ...options, mode: "detailed" });
  assert.deepEqual(names(detailed), ["日荤一"]);
  assert.match(detailed.notice, /荤素目标/);
  const next = plan({ ...options, previous: names(quick) });
  assert.deepEqual(names(next), ["中素", "日荤二"]);
});

test("shortages and exclusions never cause cross-category filling or relaxed vegan rules", () => {
  const result = plan({ recipes: mixedRecipes, groups: categoryGroups, composition: "偏荤", dishCount: 6,
    excluded: ["畜肉类"], states: { 牛肉: "liked" } });
  assert.equal(result.dishes.length, 2);
  assert.ok(result.dishes.every(item => !item.tags.includes("牛肉")));
  assert.match(result.notice, /实际提供 0 道荤菜、2 道非荤菜/);
  assert.match(result.notice, /少于目标/);
  assert.throws(() => plan({ recipes: mixedRecipes, groups: categoryGroups, composition: "全素", dishCount: 3,
    states: { 鸡蛋: "liked", 奶酪: "liked", 豆腐: "blocked" } }), /没有符合条件/);
});
