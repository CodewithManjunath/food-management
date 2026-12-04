export function estimateImpact(
  quantityByUnit: Record<string, number>,
  mealsPerKg: number,
  co2KgPerKg: number,
) {
  const kgDiverted = quantityByUnit.kg || 0;
  const meals = (quantityByUnit.meals || 0) + (quantityByUnit.portions || 0) + kgDiverted * mealsPerKg;
  return {
    kgDiverted: Math.round(kgDiverted * 100) / 100,
    mealsSaved: Math.round(meals),
    co2KgSaved: Math.round(kgDiverted * co2KgPerKg * 100) / 100,
  };
}
