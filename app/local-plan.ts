export type FoodState = "normal" | "liked" | "blocked";
export type Dish = { name: string; note: string; tags: string[]; cuisines?: string[]; staple?: string };
export type Composition = "均衡" | "偏荤" | "偏素" | "全素";
export type DishCategory = "荤菜" | "蛋奶菜" | "素菜";

export function getDishCategory(dish: Dish, groups: Record<string, string[]>): DishCategory {
  const meat = ["畜肉类", "家禽肉", "肉脏类", "鱼虾蟹", "贝类水产"].flatMap(group => groups[group] ?? []);
  if (dish.tags.some(tag => meat.includes(tag))) return "荤菜";
  const eggsAndDairy = [...(groups["蛋类"] ?? []), "牛奶", "奶油", "黄油", "奶酪", "酸奶"];
  return dish.tags.some(tag => eggsAndDairy.includes(tag)) ? "蛋奶菜" : "素菜";
}

export function getCompositionTargets(composition: Composition, dishCount: number) {
  const meat = composition === "全素" ? 0 : composition === "偏荤" ? Math.ceil(dishCount * 2 / 3)
    : composition === "偏素" ? Math.floor(dishCount / 3) : Math.ceil(dishCount / 2);
  return { meat, nonMeat: dishCount - meat };
}

type LocalPlanOptions = {
  recipes: Dish[];
  groups: Record<string, string[]>;
  excluded: string[];
  states: Record<string, FoodState>;
  mode: "quick" | "detailed";
  cuisine: string;
  dishCount: number;
  previous: string[];
  composition?: Composition;
  random?: () => number;
};

function matchesMealStyle(dish: Dish, style: string) {
  return dish.staple === style || (dish.cuisines ?? ["中餐"]).includes(style);
}

export function makeLocalPlan({ recipes, groups, excluded, states, mode, cuisine, dishCount, previous, composition, random = Math.random }: LocalPlanOptions) {
  const hasTendency = cuisine !== "不限菜系";
  const tendencyConflict = excluded.includes(cuisine);
  const blockedFoods = new Set(excluded.flatMap(category => groups[category] ?? []));
  const eligible = recipes.filter(dish =>
    (composition !== "全素" || getDishCategory(dish, groups) === "素菜") &&
    !excluded.some(category => matchesMealStyle(dish, category)) &&
    !dish.tags.some(tag => states[tag] === "blocked" || blockedFoods.has(tag))
  );
  const targets = composition ? getCompositionTargets(composition, dishCount) : null;
  // Allocate category slots before meal-style tiers. Never fill a missing
  // category with another one, even when its meal style has higher priority.
  const categories = targets ? [
    { pool: eligible.filter(dish => getDishCategory(dish, groups) === "荤菜"), count: targets.meat },
    { pool: eligible.filter(dish => getDishCategory(dish, groups) !== "荤菜"), count: targets.nonMeat }
  ] : [{ pool: eligible, count: dishCount }];
  const previousNames = new Set(previous);
  const weight = (dish: Dish) => {
    const liked = dish.tags.filter(tag => states[tag] === "liked").length;
    return (1 + 2 * Math.min(2, liked)) * (previousNames.has(dish.name) ? 0.25 : 1);
  };
  function draw(pool: Dish[]) {
    let ticket = random() * pool.reduce((total, dish) => total + weight(dish), 0);
    const index = pool.findIndex(dish => (ticket -= weight(dish)) < 0);
    return pool.splice(index < 0 ? pool.length - 1 : index, 1)[0];
  }

  const dishes: Dish[] = [];
  const selections = categories.flatMap(category => {
    const preferred = category.pool.filter(dish => matchesMealStyle(dish, cuisine));
    const tiers = !hasTendency || tendencyConflict ? [category.pool]
      : mode === "detailed" ? [preferred]
        : [preferred, category.pool.filter(dish => !matchesMealStyle(dish, cuisine))];
    let remaining = category.count;
    return tiers.map(tier => {
      const pool = [...tier];
      const selected: Dish[] = [];
      while (pool.length && remaining > 0) {
        const dish = draw(pool);
        selected.push(dish);
        dishes.push(dish);
        remaining--;
      }
      return { pool, selected };
    });
  });
  if (!dishes.length) throw new Error("现有菜库没有符合条件的菜。请返回调整荤素搭配、餐食倾向或排除项。");

  // A replacement must stay within its tier, including when quick mode fills
  // from other cuisines. Comparing sets prevents an order-only 'new' menu.
  const changeable = selections.filter(({ pool, selected }) => pool.length && selected.length);
  const repeated = dishes.length === previousNames.size && dishes.every(dish => previousNames.has(dish.name));
  if (repeated && changeable.length) {
    const choices = changeable.flatMap(({ pool, selected }) => selected.map(dish => ({ pool, dish })));
    const choice = choices[Math.floor(random() * choices.length)];
    dishes[dishes.indexOf(choice.dish)] = draw(choice.pool);
  }

  const notices: string[] = [];
  if (targets) {
    const meatCount = dishes.filter(dish => getDishCategory(dish, groups) === "荤菜").length;
    const nonMeatCount = dishes.length - meatCount;
    if (meatCount < targets.meat || nonMeatCount < targets.nonMeat) {
      notices.push(`荤素目标为 ${targets.meat} 道荤菜、${targets.nonMeat} 道${composition === "全素" ? "素菜（无蛋奶）" : "非荤菜（可含蛋奶）"}；符合条件的候选不足，实际提供 ${meatCount} 道荤菜、${nonMeatCount} 道非荤菜，未用其他类别补齐。`);
    }
    const order: Record<DishCategory, number> = { 荤菜: 0, 蛋奶菜: 1, 素菜: 2 };
    dishes.sort((a, b) => order[getDishCategory(a, groups)] - order[getDishCategory(b, groups)]);
  }
  if (hasTendency && dishes.some(dish => !matchesMealStyle(dish, cuisine))) {
    notices.push(tendencyConflict ? "已按排除项避开所选餐食类型。" : "符合餐食倾向的菜品不足，菜单包含其他符合排除条件的菜品。");
  }
  if (dishes.length < dishCount) notices.push(`本次可提供 ${dishes.length} 道菜，少于目标的 ${dishCount} 道。`);
  if (!changeable.length) notices.push("当前条件与餐食倾向下只有这一组搭配，调整选项可获得更多选择。");
  return { dishes, notice: notices.join("") };
}
