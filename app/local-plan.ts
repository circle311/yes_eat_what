export type FoodState = "normal" | "liked" | "blocked";
export type Dish = { name: string; note: string; tags: string[]; cuisines?: string[]; staple?: string };

type LocalPlanOptions = {
  recipes: Dish[];
  groups: Record<string, string[]>;
  excluded: string[];
  states: Record<string, FoodState>;
  mode: "quick" | "detailed";
  cuisine: string;
  dishCount: number;
  previous: string[];
  random?: () => number;
};

function matchesMealStyle(dish: Dish, style: string) {
  return dish.staple === style || (dish.cuisines ?? ["中餐"]).includes(style);
}

export function makeLocalPlan({ recipes, groups, excluded, states, mode, cuisine, dishCount, previous, random = Math.random }: LocalPlanOptions) {
  const hasTendency = cuisine !== "不限菜系";
  const tendencyConflict = excluded.includes(cuisine);
  const blockedFoods = new Set(excluded.flatMap(category => groups[category] ?? []));
  const eligible = recipes.filter(dish =>
    !excluded.some(category => matchesMealStyle(dish, category)) &&
    !dish.tags.some(tag => states[tag] === "blocked" || blockedFoods.has(tag))
  );
  const preferred = eligible.filter(dish => matchesMealStyle(dish, cuisine));
  // Sample each tier separately so randomization preserves meal-style priority.
  const tiers = !hasTendency || tendencyConflict ? [eligible]
    : mode === "detailed" ? [preferred]
      : [preferred, eligible.filter(dish => !matchesMealStyle(dish, cuisine))];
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
  const selections = tiers.map(tier => {
    const pool = [...tier];
    const selected: Dish[] = [];
    while (pool.length && dishes.length < dishCount) {
      const dish = draw(pool);
      selected.push(dish);
      dishes.push(dish);
    }
    return { pool, selected };
  });
  if (!dishes.length) throw new Error("现有菜库没有符合条件的菜。请返回调整餐食倾向或排除项。");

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
  if (hasTendency && dishes.some(dish => !matchesMealStyle(dish, cuisine))) {
    notices.push(tendencyConflict ? "已按排除项避开所选餐食类型。" : "符合餐食倾向的菜品不足，菜单包含其他符合排除条件的菜品。");
  }
  if (dishes.length < dishCount) notices.push(`本次可提供 ${dishes.length} 道菜，少于目标的 ${dishCount} 道。`);
  if (!changeable.length) notices.push("当前条件与餐食倾向下只有这一组搭配，调整选项可获得更多选择。");
  return { dishes, notice: notices.join("") };
}
