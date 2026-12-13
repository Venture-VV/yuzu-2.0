export const drinkMeasures = {
  energy: ['热量', '千卡'],
  protein: ['蛋白质', '克'],
  carbs: ['碳水化合物', '克'],
  fat: ['脂肪', '克'],
  sugar: ['糖', '克'],
  caffeine: ['咖啡因', '毫克'],
} as const;

export type DrinkMeasure = keyof typeof drinkMeasures;
export const measureKeys = Object.keys(drinkMeasures) as DrinkMeasure[];
export interface DrinkDetails {
  name: string;
  intro: string;
  tone: 'coconut' | 'tea' | 'coffee' | 'fruit';
  ingredients: { name: string; detail: string }[];
  portion: string;
  measures: Partial<Record<DrinkMeasure, number>>;
  allergens: string;
  report: string;
}
export interface DrinkCard {
  version: number;
  origin: string;
  link: string | null;
  details: DrinkDetails;
}
export const emptyDrinkDetails = (name: string): DrinkDetails => ({ name, intro: '', tone: 'coconut', ingredients: [], portion: '', measures: {}, allergens: '', report: '' });
