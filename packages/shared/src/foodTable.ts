/**
 * A small built-in table of common foods (ADR-0022), so a recognised food shows an estimate of its
 * nutrients without asking anyone: never a model's number. Each row is a line of Table 9 in USDA's
 * "Nutritive Value of Foods", Home and Garden Bulletin 72 (October 2002), a work of the United
 * States government in the public domain (THIRD-PARTY.md): its item number, the weight of the
 * portion in grams, and that portion's kcal, protein, fat and carbohydrate as printed ("Tr", a
 * trace, is 0). Values per 100 g are worked out from them, so every number can be looked up.
 * Rows below 14 g are left out: whole grams are too coarse for them.
 *
 * Foods are as eaten (rice, pasta, meat and most vegetables cooked). The names are ours.
 */
import { parseGrams, type Per100g } from "./foods";
import type { Locale } from "./i18n";

export interface TableFood {
  /** The item's number in the source. */
  id: number;
  name: Record<Locale, string>;
  per100g: Per100g;
}

/** Item, grams, kcal, protein, fat, carbs, English name, Macedonian name, more English and
 * Macedonian names (";" between them), and which other words its names may come with: "dry" for meat and fish, which
 * may be grilled or roasted, "exact" for none (fried or from a tin: fresh or grilled is different). */
type Row = readonly [
  id: number, grams: number, kcal: number, protein: number, fat: number, carbs: number,
  en: string, mk: string, moreEn?: string, moreMk?: string, kind?: "dry" | "exact",
];

// prettier-ignore
const ROWS: readonly Row[] = [
  // fruit
  [264, 138, 81, 0, 0, 21, "Apple", "Јаболко", "apple slices", "јаболка"],
  [271, 35, 17, 0, 0, 4, "Apricot", "Кајсија", "", "кајсии"],
  [278, 28, 50, 1, 5, 2, "Avocado", "Авокадо", "", "авокада"],
  [281, 150, 138, 2, 1, 35, "Banana", "Банана", "banana slices", "банани"],
  [282, 144, 75, 1, 1, 18, "Blackberries", "Капини", "", "капина"],
  [283, 145, 81, 1, 1, 20, "Blueberries", "Боровинки", "", "боровинка"],
  [288, 68, 49, 1, 1, 11, "Cherries", "Цреши", "sweet cherries", "цреша"],
  [293, 178, 490, 4, 1, 131, "Dates (dried)", "Урми", "dates;dried dates", "урма"],
  [297, 123, 37, 1, 0, 9, "Grapefruit", "Грејпфрут"],
  [307, 160, 114, 1, 1, 28, "Grapes", "Грозје", "red grapes;green grapes;white grapes"],
  [311, 76, 46, 1, 0, 11, "Kiwi", "Киви", "kiwi fruit;kiwifruit"],
  [312, 58, 17, 1, 0, 5, "Lemon", "Лимон", "lemon wedge;lemon slice", "лимони"],
  [319, 207, 135, 1, 1, 35, "Mango", "Манго", "", "манга"],
  [322, 160, 56, 1, 0, 13, "Melon", "Диња", "cantaloupe;cantaloupe melon", "дињи"],
  [328, 180, 85, 2, 0, 21, "Orange", "Портокал", "orange slices;orange segments", "портокали"],
  [338, 170, 73, 1, 0, 19, "Peach", "Праска", "", "праски"],
  [345, 166, 98, 1, 1, 25, "Pear", "Круша", "", "круши"],
  [350, 155, 76, 1, 1, 19, "Pineapple", "Ананас"],
  [358, 66, 36, 1, 0, 9, "Plum", "Слива", "", "сливи"],
  [366, 145, 435, 5, 1, 115, "Raisins", "Суво грозје"],
  [368, 123, 60, 1, 1, 14, "Raspberries", "Малини", "", "малина"],
  [373, 166, 50, 1, 1, 12, "Strawberries", "Јаготки", "", "јагоди;јагода"],
  [375, 84, 37, 1, 0, 9, "Mandarin", "Мандарина", "tangerine;mandarin orange", "мандарини"],
  [379, 152, 49, 1, 1, 11, "Watermelon", "Лубеница", "", "лубеници"],
  // vegetables
  [1206, 180, 38, 2, 1, 8, "Tomato", "Домат", "cherry tomatoes;tomato slices;raw tomato", "домати;чери домати"],
  [1107, 104, 14, 1, 0, 3, "Cucumber", "Краставица", "cucumber slices", "краставици"],
  [1126, 56, 10, 1, 0, 2, "Lettuce", "Зелена салата", "lettuce leaves;leaf lettuce;leafy greens;romaine lettuce;salad leaves", "марула"],
  [1137, 160, 61, 2, 0, 14, "Onion", "Кромид", "red onion;white onion;raw onion", "кромиди"],
  [1143, 100, 32, 2, 0, 7, "Spring onion", "Млад кромид", "green onion;scallions"],
  [1080, 110, 47, 1, 0, 11, "Carrot", "Морков", "raw carrot;carrot sticks", "моркови"],
  [1082, 156, 70, 2, 0, 16, "Boiled carrots", "Варен морков", "cooked carrots;steamed carrots", "варени моркови"],
  [1155, 149, 40, 1, 0, 10, "Pepper (sweet)", "Пиперка", "bell pepper;sweet pepper;red pepper;green pepper;yellow pepper;red bell pepper;green bell pepper;yellow bell pepper;peppers", "пиперки;црвена пиперка;зелена пиперка"],
  [1067, 156, 44, 5, 1, 8, "Broccoli", "Брокула", "broccoli florets", "брокули"],
  [1087, 124, 29, 2, 1, 5, "Cauliflower", "Карфиол", "cauliflower florets"],
  [1072, 70, 18, 1, 0, 4, "Cabbage", "Зелка", "white cabbage;raw cabbage"],
  [1186, 236, 45, 2, 0, 10, "Sauerkraut", "Кисела зелка"],
  [1096, 120, 83, 2, 3, 15, "Coleslaw", "Салата колслоу", "", "колслоу"],
  [1193, 180, 41, 5, 0, 7, "Spinach", "Спанаќ", "spinach leaves"],
  [1197, 180, 36, 2, 1, 8, "Courgette", "Тиквичка", "zucchini;summer squash", "тиквички"],
  [1111, 99, 28, 1, 0, 7, "Aubergine", "Модар патлиџан", "eggplant", "патлиџан;модри патлиџани;патлиџани"],
  [1130, 156, 42, 3, 1, 8, "Mushrooms", "Печурки", "button mushrooms;champignons", "шампињони;печурка;шампињон"],
  [1049, 125, 44, 2, 0, 10, "Green beans", "Боранија", "string beans;french beans"],
  [1151, 160, 125, 8, 0, 23, "Peas", "Грашок", "green peas"],
  [1103, 210, 166, 5, 1, 41, "Sweetcorn", "Пченка", "corn;sweet corn;corn kernels"],
  [1057, 170, 75, 3, 0, 17, "Beetroot", "Цвекло", "beets"],
  [1091, 120, 19, 1, 0, 4, "Celery", "Целер", "celery sticks"],
  [1040, 180, 43, 5, 1, 8, "Asparagus", "Аспарагус", "", "шпаргла"],
  [1070, 156, 61, 4, 1, 14, "Brussels sprouts", "Прокељ"],
  [1119, 104, 32, 1, 0, 8, "Leek", "Праз"],
  [1182, 245, 49, 2, 0, 12, "Pumpkin", "Тиква"],
  [1168, 156, 134, 3, 0, 31, "Boiled potatoes", "Варен компир", "potatoes;boiled potato;new potatoes", "компир;компири;варени компири"],
  [1163, 202, 220, 5, 0, 51, "Baked potato", "Печен компир", "jacket potato;baked potatoes", "печени компири"],
  [1176, 210, 223, 4, 9, 35, "Mashed potatoes", "Пире од компири", "mashed potato;potato puree;potato mash", "компир пире"],
  [1200, 146, 150, 3, 0, 35, "Sweet potato", "Сладок компир", "baked sweet potato", "батат;слатки компири;батати"],
  [838, 169, 578, 7, 31, 67, "French fries", "Помфрит", "fries;fried potatoes;potato fries", "пржени компири;помфри"],
  [1179, 250, 358, 7, 21, 28, "Potato salad", "Компир салата"],
  [1145, 60, 244, 3, 16, 23, "Onion rings", "Поховани прстени од кромид", "fried onion rings"],
  [1247, 22, 25, 0, 2, 1, "Black olives", "Црни маслинки", "olives", "маслинки;маслинка"],
  [1246, 17, 20, 0, 2, 0, "Green olives", "Зелени маслинки", "", "зелена маслинка"],
  [1253, 65, 12, 0, 0, 3, "Pickled cucumber", "Кисела краставичка", "pickles;gherkins;dill pickle", "кисели краставички"],
  // grains
  [636, 158, 205, 4, 0, 45, "Rice", "Ориз", "white rice;basmati rice;jasmine rice;long grain rice", "бел ориз"],
  [634, 195, 216, 5, 2, 45, "Brown rice", "Интегрален ориз", "wholegrain rice"],
  [646, 140, 197, 7, 1, 40, "Pasta", "Тестенини", "spaghetti;macaroni;penne;fusilli;rigatoni;tagliatelle;linguine", "шпагети;макарони;паста"],
  [647, 140, 174, 7, 1, 37, "Wholewheat pasta", "Интегрални тестенини", "whole wheat pasta;whole grain pasta;wholewheat spaghetti;whole wheat spaghetti"],
  [598, 160, 213, 8, 2, 40, "Egg noodles", "Јајчени нудли", "noodles", "нудли"],
  [557, 157, 176, 6, 0, 36, "Couscous", "Кускус"],
  [497, 182, 151, 6, 0, 34, "Bulgur", "Булгур", "bulgur wheat"],
  [495, 168, 155, 6, 1, 33, "Buckwheat", "Хељда", "buckwheat groats", "елда"],
  [433, 234, 145, 6, 2, 25, "Porridge", "Овесна каша", "oatmeal;oat porridge"],
  [427, 242, 145, 3, 0, 31, "Polenta", "Палента", "grits;corn grits", "качамак"],
  [417, 45, 120, 4, 2, 22, "White bread", "Бел леб", "bread;toast;bread slice;slice of bread;bread roll;white toast", "леб;тост;лепче"],
  [419, 28, 69, 3, 1, 13, "Wholemeal bread", "Интегрален леб", "whole wheat bread;wholewheat bread;whole grain bread;wholegrain bread;brown bread;whole wheat toast", "црн леб"],
  [409, 32, 83, 3, 1, 15, "Rye bread", "Ржан леб"],
  [395, 25, 69, 2, 1, 13, "Baguette", "Багет", "french bread"],
  [404, 60, 165, 5, 1, 33, "Pita bread", "Пита-леб", "pita;flatbread"],
  [571, 57, 231, 5, 12, 26, "Croissant", "Кроасан", "butter croissant"],
  [661, 32, 104, 3, 2, 18, "Flour tortilla", "Тортилја", "tortilla"],
  [605, 38, 74, 2, 1, 14, "Pancake (American)", "Американска палачинка", "pancakes"],
  [662, 75, 218, 6, 11, 25, "Waffle", "Вафла", "", "вафли"],
  [456, 30, 112, 2, 0, 26, "Corn flakes", "Корнфлекс", "cornflakes"],
  [472, 55, 248, 6, 10, 36, "Granola", "Гранола"],
  [564, 45, 195, 4, 5, 32, "Crackers", "Крекери", "saltine crackers"],
  [632, 60, 229, 5, 2, 48, "Pretzels", "Солени переци", "salted pretzels", "переци"],
  // legumes
  [676, 177, 225, 15, 1, 40, "Kidney beans", "Црвен грав", "red beans;red kidney beans"],
  [675, 177, 209, 15, 1, 37, "White beans", "Бел грав", "great northern beans;cannellini beans", "грав"],
  [674, 172, 227, 15, 1, 41, "Black beans", "Црн грав"],
  [695, 164, 269, 15, 4, 45, "Chickpeas", "Наут", "garbanzo beans", "леблебија"],
  [703, 198, 230, 18, 1, 40, "Lentils", "Леќа"],
  [702, 14, 23, 1, 1, 2, "Hummus", "Хумус"],
  [728, 81, 62, 7, 4, 2, "Tofu", "Тофу", "firm tofu"],
  [672, 95, 549, 20, 48, 19, "Almonds", "Бадеми", "", "бадем"],
  [733, 120, 785, 18, 78, 16, "Walnuts", "Ореви", "", "орев"],
  [700, 115, 722, 17, 70, 19, "Hazelnuts", "Лешници", "", "лешник"],
  [709, 146, 854, 35, 73, 31, "Peanuts", "Кикирики", "roasted peanuts"],
  [692, 130, 749, 21, 63, 37, "Cashews", "Индиски ореви", "cashew nuts", "кашу"],
  [721, 28, 161, 6, 13, 8, "Pistachios", "Ф'стаци", "pistachio nuts"],
  [730, 32, 186, 6, 16, 8, "Sunflower seeds", "Семки од сончоглед", "", "сончогледови семки"],
  [713, 16, 95, 4, 8, 3, "Peanut butter", "Путер од кикирики"],
  // dairy
  [118, 244, 150, 8, 8, 11, "Milk (whole)", "Млеко", "milk;whole milk;glass of milk", "полномасно млеко"],
  [119, 244, 121, 8, 5, 12, "Semi-skimmed milk", "Делумно обезмастено млеко", "low fat milk;reduced fat milk"],
  [727, 245, 81, 7, 5, 4, "Soy milk", "Сојино млеко", "soya milk"],
  [138, 227, 139, 8, 7, 11, "Plain yoghurt", "Јогурт", "yoghurt;yogurt;plain yogurt;natural yoghurt;natural yogurt", "кисело млеко"],
  [134, 227, 231, 10, 2, 43, "Fruit yoghurt", "Овошен јогурт", "fruit yogurt;strawberry yoghurt;strawberry yogurt"],
  [56, 113, 455, 28, 37, 1, "Cheddar", "Чедар", "cheddar cheese"],
  [69, 28, 80, 6, 6, 1, "Mozzarella", "Моцарела", "mozzarella cheese;fresh mozzarella"],
  [67, 28, 75, 4, 6, 1, "Feta", "Бело сирење (фета)", "feta cheese", "фета;сирење;бело сирење"],
  [73, 100, 456, 42, 30, 4, "Parmesan", "Пармезан", "parmesan cheese;grated parmesan"],
  [79, 28, 107, 8, 8, 1, "Emmental", "Ементалер", "swiss cheese;emmental cheese;emmentaler", "ементал"],
  [58, 210, 217, 26, 9, 6, "Cottage cheese", "Зрнесто сирење"],
  [77, 246, 428, 28, 32, 7, "Ricotta", "Рикота", "ricotta cheese"],
  [95, 230, 493, 7, 48, 10, "Sour cream", "Кисела павлака"],
  [91, 238, 821, 5, 88, 7, "Whipping cream", "Слатка павлака", "heavy cream;heavy whipping cream"],
  [112, 66, 133, 2, 7, 16, "Ice cream", "Сладолед", "vanilla ice cream"],
  [147, 136, 211, 17, 14, 2, "Boiled egg", "Варено јајце", "egg;eggs;boiled eggs;hard boiled egg;hard boiled eggs;soft boiled egg", "јајце;јајца;варени јајца"],
  [145, 46, 92, 6, 7, 1, "Fried egg", "Пржено јајце", "fried eggs;sunny side up egg", "пржени јајца;јајце на око"],
  [149, 61, 101, 7, 7, 1, "Scrambled eggs", "Кајгана", "scrambled egg;omelette;omelet", "омлет;матени јајца"],
  // fats
  [151, 113, 813, 1, 92, 0, "Butter", "Путер"],
  [160, 227, 1626, 2, 183, 1, "Margarine", "Маргарин"],
  [175, 216, 1909, 0, 216, 0, "Olive oil", "Маслиново масло"],
  [187, 218, 1927, 0, 218, 0, "Sunflower oil", "Сончогледово масло", "vegetable oil;cooking oil", "масло за јадење"],
  [197, 14, 99, 0, 11, 0, "Mayonnaise", "Мајонез", "mayo"],
  // meat
  [876, 86, 142, 27, 3, 0, "Chicken breast", "Пилешки гради", "chicken;chicken breast fillet;chicken fillet;grilled chicken;chicken breast slices", "пилешко;пилешко месо;пилешко филе;пилешко на скара", "dry"],
  [878, 52, 109, 13, 6, 0, "Chicken thigh", "Пилешки карабатак", "", "карабатак", "dry"],
  [877, 44, 76, 12, 2, 0, "Chicken drumstick", "Пилешки копан", "chicken leg", "копан;пилешки батак", "dry"],
  [871, 49, 159, 10, 11, 5, "Chicken wings (fried)", "Пржени пилешки крилца", "chicken wings;fried chicken wings", "пилешки крилца", "exact"],
  [868, 140, 364, 35, 18, 13, "Fried chicken", "Поховано пилешко", "breaded chicken;fried chicken breast;breaded chicken breast", "", "exact"],
  [827, 106, 319, 18, 21, 15, "Chicken nuggets", "Пилешки нагетси", "", "", "exact"],
  [885, 85, 133, 25, 3, 0, "Turkey", "Мисиркино месо", "turkey breast", "мисирка", "dry"],
  [883, 221, 444, 52, 25, 0, "Duck", "Месо од патка", "duck breast", "патка", "dry"],
  [740, 85, 231, 21, 16, 0, "Minced beef", "Мелено говедско", "ground beef;beef patty;burger patty", "мелено месо", "dry"],
  [747, 85, 219, 24, 13, 0, "Beef steak", "Говедски стек", "beef;steak;sirloin steak", "говедско;говедско месо;стек;стекови;говедски стекови", "dry"],
  [794, 85, 179, 31, 5, 0, "Veal", "Телешко месо", "veal cutlet", "телешко", "dry"],
  [755, 85, 219, 22, 14, 0, "Lamb", "Јагнешко месо", "leg of lamb", "јагнешко", "dry"],
  [764, 85, 204, 24, 11, 0, "Pork chop", "Свински котлет", "pork;pork loin;pork steak", "свинско;свинско месо;свински котлети", "dry"],
  [759, 19, 109, 6, 9, 0, "Bacon", "Сланина", "bacon strips;fried bacon;crispy bacon", "", "dry"],
  [786, 45, 144, 5, 13, 1, "Frankfurter", "Виршла", "wiener;frankfurter sausage", "виршли", "dry"],
  [788, 26, 96, 5, 8, 0, "Sausage", "Колбас", "sausages;pork sausage", "колбаси", "dry"],
  [790, 57, 143, 8, 11, 1, "Salami", "Салама", "salami slices", "", "dry"],
  [246, 155, 335, 42, 17, 0, "Salmon", "Лосос", "salmon fillet", "филе од лосос", "dry"],
  [248, 85, 99, 16, 4, 0, "Smoked salmon", "Чаден лосос", "", "", "dry"],
  [216, 90, 95, 21, 1, 0, "Cod", "Бакалар", "cod fillet", "", "dry"],
  [257, 85, 144, 21, 6, 0, "Trout", "Пастрмка", "trout fillet", "пастрмки", "dry"],
  [261, 85, 99, 22, 1, 0, "Tuna (in water)", "Туна (во вода)", "tuna;canned tuna", "туна", "exact"],
  [260, 85, 168, 25, 7, 0, "Tuna (in oil)", "Туна (во масло)", "tuna in oil", "туна во масло", "exact"],
  [259, 85, 118, 25, 1, 0, "Tuna steak", "Стек од туна", "grilled tuna;seared tuna;roasted tuna;baked tuna;fresh tuna;tuna fillet", "туна на скара;печена туна;свежа туна", "dry"],
  [249, 85, 177, 21, 10, 0, "Sardines", "Сардини", "", "", "exact"],
  [254, 85, 102, 20, 2, 1, "Prawns", "Ракчиња", "shrimp", "гамбори", "dry"],
  [226, 57, 155, 9, 7, 14, "Fish fingers", "Рибни стапчиња", "fish sticks", "", "exact"],
  // dishes
  [851, 63, 140, 8, 3, 21, "Cheese pizza", "Пица маргарита", "pizza;pizza margherita;margherita pizza", "пица"],
  [853, 71, 181, 10, 7, 20, "Pepperoni pizza", "Пица со пеперони", "pizza pepperoni;salami pizza"],
  [841, 106, 272, 12, 10, 34, "Hamburger", "Хамбургер", "burger;beef burger"],
  [820, 113, 295, 16, 14, 27, "Cheeseburger", "Чизбургер"],
  [844, 98, 242, 10, 15, 18, "Hot dog", "Хот-дог", "", "хот дог"],
  [828, 253, 256, 25, 8, 22, "Chili con carne", "Чили кон карне"],
  [803, 252, 260, 11, 10, 31, "Spaghetti with meatballs", "Шпагети со ќофтиња", "pasta with meatballs;spaghetti and meatballs"],
  [797, 232, 218, 11, 12, 16, "Beef stew", "Говедско рагу"],
  [911, 244, 85, 2, 2, 17, "Tomato soup", "Доматна супа", "", "супа од домати"],
  [917, 240, 122, 4, 4, 19, "Vegetable soup", "Супа од зеленчук", "", "зеленчукова супа"],
  [928, 252, 58, 2, 1, 9, "Chicken noodle soup", "Пилешка супа", "chicken soup"],
  // sauces
  [1216, 245, 74, 3, 0, 18, "Tomato sauce", "Сос од домати", "", "доматен сос"],
  [942, 250, 143, 4, 5, 21, "Pasta sauce", "Сос за тестенини", "marinara sauce;spaghetti sauce"],
  [1214, 262, 215, 10, 1, 51, "Tomato paste", "Доматно пире"],
  [1231, 240, 250, 4, 1, 65, "Ketchup", "Кечап", "tomato ketchup"],
  [941, 16, 9, 1, 0, 1, "Soy sauce", "Соја сос", "soya sauce"],
  // sweets
  [1005, 339, 1031, 1, 0, 279, "Honey", "Мед"],
  [1006, 20, 56, 0, 0, 14, "Jam", "Џем", "strawberry jam", "мармалад"],
  [1026, 200, 774, 0, 0, 200, "Sugar", "Шеќер", "white sugar"],
  [955, 44, 226, 3, 14, 26, "Milk chocolate", "Млечно чоколадо", "chocolate;chocolate bar", "чоколадо"],
  [960, 168, 805, 7, 50, 106, "Dark chocolate", "Црно чоколадо"],
  [1010, 147, 150, 5, 3, 28, "Chocolate pudding", "Чоколаден пудинг"],
  [1015, 113, 184, 2, 8, 25, "Rice pudding", "Сутлијаш"],
  [500, 95, 340, 5, 14, 51, "Chocolate cake", "Чоколадна торта"],
  [520, 80, 257, 4, 18, 20, "Cheesecake", "Чизкејк"],
  [491, 56, 227, 3, 9, 36, "Brownie", "Брауни", "chocolate brownie;brownies;chocolate brownies"],
  [618, 155, 411, 4, 19, 58, "Apple pie", "Пита со јаболка"],
  [578, 60, 242, 4, 14, 27, "Doughnut", "Крофна", "donut;glazed doughnut", "крофни"],
  // drinks
  [329, 248, 112, 2, 0, 26, "Orange juice", "Сок од портокал"],
  [267, 248, 117, 0, 0, 29, "Apple juice", "Сок од јаболко"],
  [14, 370, 152, 0, 0, 38, "Cola", "Кола", "coke;coca cola"],
  [29, 178, 4, 0, 0, 1, "Coffee", "Кафе", "black coffee"],
];

/**
 * German names and search aliases for every row in `FOOD_TABLE`, keyed by USDA item ID.
 * Ready to wire into `TableFood.name.de` when `Locale` widens to include `"de"`.
 */
export const FOOD_DE: Readonly<Record<number, readonly [name: string, moreDe?: string]>> = {
  // fruit
  264: ["Apfel", "Äpfel;Apfelscheiben"],
  271: ["Aprikose", "Aprikosen;Marille"],
  278: ["Avocado", "Avocados"],
  281: ["Banane", "Bananen;Bananenscheiben"],
  282: ["Brombeeren", "Brombeere"],
  283: ["Heidelbeeren", "Blaubeeren;Heidelbeere;Blaubeere"],
  288: ["Kirschen", "Kirsche;Süsskirschen"],
  293: ["Datteln (getrocknet)", "Datteln;Dattel"],
  297: ["Grapefruit", "Pampelmuse"],
  307: ["Trauben", "Weintrauben;rote Trauben;grüne Trauben"],
  311: ["Kiwi", "Kiwis"],
  312: ["Zitrone", "Zitronen;Zitronenscheibe"],
  319: ["Mango", "Mangos"],
  322: ["Melone", "Zuckermelone;Cantaloupe"],
  328: ["Orange", "Orangen;Apfelsine"],
  338: ["Pfirsich", "Pfirsiche"],
  345: ["Birne", "Birnen"],
  350: ["Ananas"],
  358: ["Pflaume", "Pflaumen;Zwetschge"],
  366: ["Rosinen", "Sultaninen"],
  368: ["Himbeeren", "Himbeere"],
  373: ["Erdbeeren", "Erdbeere"],
  375: ["Mandarine", "Mandarinen;Clementine"],
  379: ["Wassermelone", "Wassermelonen"],
  // vegetables
  1206: ["Tomate", "Tomaten;Kirschtomaten;Cherrytomaten"],
  1107: ["Gurke", "Salatgurke;Gurken;Gurkenscheiben"],
  1126: ["Kopfsalat", "Blattsalat;Salat;grüner Salat;Römersalat"],
  1137: ["Zwiebel", "Zwiebeln;rote Zwiebel;weisse Zwiebel"],
  1143: ["Frühlingszwiebel", "Lauchzwiebel;Frühlingszwiebeln"],
  1080: ["Karotte", "Möhre;Karotten;Möhren;Rüebli"],
  1082: ["Gekochte Karotten", "gekochte Möhren;gedünstete Karotten"],
  1155: ["Paprika", "Gemüsepaprika;rote Paprika;gelbe Paprika;grüne Paprika"],
  1067: ["Brokkoli", "Broccoli"],
  1087: ["Blumenkohl"],
  1072: ["Weisskohl", "Kohl;Weisskraut"],
  1186: ["Sauerkraut"],
  1096: ["Krautsalat", "Coleslaw"],
  1193: ["Spinat", "Blattspinat"],
  1197: ["Zucchini"],
  1111: ["Aubergine", "Auberginen;Melanzani"],
  1130: ["Pilze", "Champignons;Pilz;Champignon"],
  1049: ["Grüne Bohnen", "Buschbohnen;Schnittbohnen"],
  1151: ["Erbsen", "grüne Erbsen"],
  1103: ["Mais", "Zuckermais"],
  1057: ["Rote Bete", "Randen;Rote Rübe"],
  1091: ["Sellerie", "Staudensellerie;Stangensellerie"],
  1040: ["Spargel"],
  1070: ["Rosenkohl", "Kohlsprossen"],
  1119: ["Lauch", "Porree"],
  1182: ["Kürbis"],
  1168: ["Salzkartoffeln", "gekochte Kartoffeln;Kartoffeln;Kartoffel"],
  1163: ["Ofenkartoffel", "Folienkartoffel;Backkartoffel"],
  1176: ["Kartoffelpüree", "Kartoffelbrei;Kartoffelstock"],
  1200: ["Süsskartoffel", "Süsskartoffeln"],
  838: ["Pommes frites", "Pommes"],
  1179: ["Kartoffelsalat"],
  1145: ["Zwiebelringe", "frittierte Zwiebelringe"],
  1247: ["Schwarze Oliven", "Oliven"],
  1246: ["Grüne Oliven"],
  1253: ["Gewürzgurke", "Essiggurke;Saure Gurke;Cornichons"],
  // grains
  636: ["Reis", "weisser Reis;Basmatireis;Jasminreis"],
  634: ["Vollkornreis", "Naturreis;brauner Reis"],
  646: ["Nudeln", "Pasta;Spaghetti;Penne;Fusilli;Tagliatelle;Makkaroni"],
  647: ["Vollkornnudeln", "Vollkornpasta;Vollkornspaghetti"],
  598: ["Eiernudeln"],
  557: ["Couscous", "Kuskus"],
  497: ["Bulgur"],
  495: ["Buchweizen"],
  433: ["Haferbrei", "Porridge;Haferflockenbrei"],
  427: ["Polenta", "Maisgriess"],
  417: ["Weissbrot", "Brot;Toast;Toastbrot;Brötchen"],
  419: ["Vollkornbrot", "Vollkorntoast"],
  409: ["Roggenbrot"],
  395: ["Baguette"],
  404: ["Fladenbrot", "Pitabrot;Pita"],
  571: ["Croissant", "Buttercroissant;Gipfeli"],
  661: ["Weizentortilla", "Tortilla"],
  605: ["Pfannkuchen (amerikanisch)", "Pancake;Pancakes"],
  662: ["Waffel", "Waffeln"],
  456: ["Cornflakes"],
  472: ["Granola", "Knuspermüsli"],
  564: ["Cracker", "Salzcracker"],
  632: ["Salzbrezeln", "Brezeln;Brezel"],
  // legumes & nuts
  676: ["Kidneybohnen", "rote Bohnen"],
  675: ["Weisse Bohnen"],
  674: ["Schwarze Bohnen"],
  695: ["Kichererbsen"],
  703: ["Linsen"],
  702: ["Hummus"],
  728: ["Tofu", "Naturtofu"],
  672: ["Mandeln", "Mandel"],
  733: ["Walnüsse", "Walnuss;Baumnüsse"],
  700: ["Haselnüsse", "Haselnuss"],
  709: ["Erdnüsse", "Erdnuss"],
  692: ["Cashewnüsse", "Cashews;Cashew"],
  721: ["Pistazien", "Pistazie"],
  730: ["Sonnenblumenkerne"],
  713: ["Erdnussbutter", "Erdnussmus"],
  // dairy & eggs
  118: ["Vollmilch", "Milch"],
  119: ["Fettarme Milch", "halbfette Milch;teilentrahmte Milch"],
  727: ["Sojamilch", "Sojadrink"],
  138: ["Naturjoghurt", "Joghurt"],
  134: ["Fruchtjoghurt", "Erdbeerjoghurt"],
  56: ["Cheddar", "Cheddarkäse"],
  69: ["Mozzarella"],
  67: ["Feta", "Schafskäse;Hirtenkäse"],
  73: ["Parmesan"],
  79: ["Emmentaler", "Emmental"],
  58: ["Hüttenkäse", "Körniger Frischkäse"],
  77: ["Ricotta"],
  95: ["Saure Sahne", "Sauerrahm"],
  91: ["Schlagsahne", "Rahm;Vollrahm"],
  112: ["Eiscreme", "Eis;Vanilleeis"],
  147: ["Gekochtes Ei", "Ei;Eier;gekochte Eier"],
  145: ["Spiegelei", "Spiegeleier"],
  149: ["Rührei", "Rühreier;Omelett"],
  // fats
  151: ["Butter"],
  160: ["Margarine"],
  175: ["Olivenöl"],
  187: ["Sonnenblumenöl", "Pflanzenöl;Speiseöl"],
  197: ["Mayonnaise", "Mayo"],
  // meat & fish
  876: ["Hähnchenbrust", "Pouletbrust;Hühnerbrust;Hähnchen"],
  878: ["Hähnchenschenkel (Oberschenkel)", "Hühnerschenkel"],
  877: ["Hähnchenunterschenkel", "Hähnchenkeule"],
  871: ["Frittierte Hähnchenflügel", "Chicken Wings;Hähnchenflügel"],
  868: ["Paniertes Hähnchen", "Backhähnchen;frittiertes Hähnchen"],
  827: ["Chicken Nuggets", "Hähnchennuggets"],
  885: ["Pute", "Putenbrust;Truthahn"],
  883: ["Ente", "Entenbrust"],
  740: ["Rinderhackfleisch", "Hackfleisch;Rinderhack"],
  747: ["Rindersteak", "Rindfleisch;Steak"],
  794: ["Kalbfleisch", "Kalbschnitzel"],
  755: ["Lammfleisch", "Lamm"],
  764: ["Schweinekotelett", "Schweinefleisch;Schwein"],
  759: ["Speck", "Bacon"],
  786: ["Wiener Würstchen", "Frankfurter;Wienerli"],
  788: ["Wurst", "Bratwurst;Würstchen"],
  790: ["Salami"],
  246: ["Lachs", "Lachsfilet"],
  248: ["Räucherlachs", "geräucherter Lachs"],
  216: ["Kabeljau", "Dorsch"],
  257: ["Forelle", "Forellenfilet"],
  261: ["Thunfisch (in Wasser)", "Thunfisch;Thunfisch Dose"],
  260: ["Thunfisch (in Öl)"],
  259: ["Thunfischsteak", "frischer Thunfisch"],
  249: ["Sardinen"],
  254: ["Garnelen", "Shrimps;Crevetten"],
  226: ["Fischstäbchen"],
  // dishes
  851: ["Pizza Margherita", "Pizza;Käsepizza"],
  853: ["Salamipizza", "Pizza Salami;Pepperoni-Pizza"],
  841: ["Hamburger", "Burger"],
  820: ["Cheeseburger"],
  844: ["Hot Dog", "Hotdog"],
  828: ["Chili con Carne"],
  803: ["Spaghetti mit Fleischbällchen"],
  797: ["Rindergulasch", "Rinderragout"],
  911: ["Tomatensuppe"],
  917: ["Gemüsesuppe"],
  928: ["Hühnersuppe", "Hühnernudelsuppe"],
  // sauces
  1216: ["Tomatensosse", "Tomatensauce"],
  942: ["Pastasosse", "Pastasauce;Nudelsosse"],
  1214: ["Tomatenmark"],
  1231: ["Ketchup", "Tomatenketchup"],
  941: ["Sojasosse", "Sojasauce"],
  // sweets
  1005: ["Honig"],
  1006: ["Marmelade", "Konfitüre;Erdbeermarmelade"],
  1026: ["Zucker", "weisser Zucker"],
  955: ["Vollmilchschokolade", "Milchschokolade;Schokolade"],
  960: ["Zartbitterschokolade", "dunkle Schokolade"],
  1010: ["Schokoladenpudding", "Schokopudding"],
  1015: ["Milchreis"],
  500: ["Schokoladenkuchen", "Schokotorte"],
  520: ["Käsekuchen", "Cheesecake"],
  491: ["Brownie", "Schokobrownie;Brownies"],
  618: ["Apfelkuchen", "Apfeltorte"],
  578: ["Donut", "Berliner;Krapfen"],
  // drinks
  329: ["Orangensaft", "O-Saft"],
  267: ["Apfelsaft"],
  14: ["Cola"],
  29: ["Kaffee", "schwarzer Kaffee"],
};

const one = (value: number) => Math.round(value * 10) / 10;

export const FOOD_TABLE: readonly TableFood[] = ROWS.map(([id, grams, kcal, protein, fat, carbs, en, mk]) => {
  const of = (value: number) => (value / grams) * 100;
  return {
    id,
    name: { en, de: FOOD_DE[id]![0], mk },
    per100g: {
      kcal: Math.round(of(kcal)),
      protein_g: one(of(protein)),
      carbs_g: one(of(carbs)),
      fat_g: one(of(fat)),
    },
  };
});

/** Words that do not change the values of a food "as eaten". "Fried", "raw" and "dry" do, and
 * "whole" can (a whole chicken has its skin). The neuter "свежо" is left out: "свежо сирење" is
 * another cheese than "сирење". */
const NEUTRAL = new Set(
  (
    "a of the fresh cooked boiled steamed plain sliced chopped diced shredded grated piece slice portion " +
    "свеж свежа свежи варен варена варено варени готвен готвена готвено готвени " +
    "исечен исечена исечено исечени сечкан сечкана сечкано сечкани рендан рендана рендано рендани парче парчиња"
  ).split(" "),
);
/** Dry heat adds little to meat and fish; on vegetables and potatoes it usually comes with oil. */
const DRY_HEAT = new Set(
  "grilled roasted roast baked broiled seared печен печена печено печени на скара".split(" "),
);
/** Roasted, these are whole birds with the skin, not the skinless meat they stand for alone. */
const WITH_SKIN = new Set(["chicken", "пилешко", "пилешко месо", "duck", "патка", "месо од патка"]);
/** "2 % milk", "yoghurt 0%", "cola 0": a variant the table does not know. */
const VARIANT = /%|(^|[^\d.,])0([.,]0+)?(?![\d.,])/;

function singular(word: string): string {
  if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(o|sh|ch|x)es$/.test(word)) return word.slice(0, -2);
  return /[^s]s$/.test(word) ? word.slice(0, -1) : word;
}

function rawWords(text: string): string[] {
  // Latin and Cyrillic letters by range: the phone's engine may lack \p{L}.
  // "ф'стаци" is one word, with any apostrophe or none; "Weißbrot" is the table's "Weissbrot".
  return text.toLowerCase().replace(/ß/g, "ss").replace(/['\u2018\u2019\u02bc`]/g, "").match(/[a-z\u00df-\u024f\u0400-\u04ff]+/g) ?? [];
}

function words(text: string): string[] {
  return rawWords(text).map(singular);
}

const KEYS = ROWS.map(([, , , , , , en, mk, moreEn = "", moreMk = ""]) =>
  [en, mk, ...moreEn.split(";"), ...moreMk.split(";")].map(words).filter((w) => w.length > 0),
);
const BY_NAME = new Map(KEYS.flatMap((names, index) => names.map((w) => [w.join(" "), index] as const)));

/** The table's food with this name (English or Macedonian), or null: a name that is not known
 * exactly, apart from neutral words, has no values rather than those of something similar. */
export function matchFood(text: string): TableFood | null {
  if (VARIANT.test(text)) return null;
  const all = words(text);
  const exact = BY_NAME.get(all.join(" "));
  if (exact !== undefined) return FOOD_TABLE[exact]!;
  const plain = all.filter((w) => !NEUTRAL.has(w));
  const index = BY_NAME.get(plain.join(" "));
  if (index !== undefined) return ROWS[index]![10] === "exact" ? null : FOOD_TABLE[index]!;
  const food = plain.filter((w) => !DRY_HEAT.has(w)).join(" ");
  const meat = WITH_SKIN.has(food) ? undefined : BY_NAME.get(food);
  return meat !== undefined && ROWS[meat]![10] === "dry" ? FOOD_TABLE[meat]! : null;
}

/** More names, for the search only: the row fits, and the user sees whose values they pick. The
 * automatic match after a photo (`matchFood`) does not know them. */
const SEARCH_NAMES: Readonly<Record<number, string>> = {
  249: "canned sardines;tinned sardines;сардини од конзерва",
  260: "canned tuna (in oil);tinned tuna (in oil)",
  261: "tinned tuna;canned tuna (in water);tinned tuna (in water);туна од конзерва",
  1103: "canned corn;tinned corn;canned sweetcorn;tinned sweetcorn;пченка од конзерва",
  1151: "frozen peas;замрзнат грашок",
};

/** Whole words only: "ham" is not the hamburger, "water" not the watermelon, "ei" not "eis". */
const NOT_A_BEGINNING = new Set(["ham", "water", "wasser", "ei"]);

/** An amount in grams at the start or at the end. */
const GRAMS =
  /^\s*(\d+(?:[.,]\d+)?)\s*(?:grams?|грама?|gr?\.?|гр?\.?)(?:\s+(?:of\s+)?|$)|(?:^|\s)\(?(\d+(?:[.,]\d+)?)\s*(?:grams?|грама?|gr?\.?|гр?\.?)\)?\s*$/i;

/** "100 g rice", "ориз 150 г": the food searched for and the grams typed with it (null without). */
export function splitGrams(query: string): { text: string; grams: string | null } {
  const found = GRAMS.exec(query);
  const text = query.replace(GRAMS, "").trim();
  const grams = found?.[1] ?? found?.[2];
  return grams && text && parseGrams(grams) !== null ? { text, grams } : { text: query.trim(), grams: null };
}

const LATIN: Readonly<Record<string, string>> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "z", з: "z", ѕ: "dz", и: "i", ј: "j", к: "k", л: "l", љ: "lj",
  м: "m", н: "n", њ: "nj", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "c", џ: "dz", ш: "s",
};

/** Macedonian words in plain Latin letters, the same however they were typed: "грашок", "grašok",
 * "grashok" and "grasok". Ѓ and ќ lose their accent like the Latin letters (ǵ, ḱ). */
function latin(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/['\u2018\u2019\u02bc`]/g, "")
      .replace(/ć/g, "k")
      .replace(/đ/g, "g")
      .replace(/ß/g, "ss")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[а-џ]/g, (letter) => LATIN[letter] ?? letter)
      .replace(/([szc])h/g, "$1")
      .replace(/([gk])j/g, "$1")
      .match(/[a-z]+/g) ?? []
  );
}

/** "1,5 %": what is sold as semi-skimmed milk; the table's row for it has 2 %. */
const LOW_FAT = /(^|[^\d.,])[12]([.,]\d+)?\s*%/;
const SEMI_SKIMMED_MILK = 119;

interface SearchName {
  words: readonly string[];
  /** Without what is in brackets: "Tuna (in water)" is no answer to "water". */
  main: readonly string[];
}

const searchNames = (split: (text: string) => string[], only: (name: string) => boolean = () => true) =>
  ROWS.map(([id, , , , , , en, mk, moreEn = "", moreMk = ""]) =>
    [en, mk, ...moreEn.split(";"), ...moreMk.split(";"), ...(SEARCH_NAMES[id] ?? "").split(";")]
      .filter(only)
      .map((name): SearchName => ({ words: split(name), main: split(name.replace(/\(.*\)/, "")) }))
      .filter((name) => name.words.length > 0),
  );
const NAMES = searchNames(words);
const GERMAN_NAMES = ROWS.map(([id]) => {
  const [de = "", moreDe = ""] = FOOD_DE[id] ?? [];
  return [de, ...moreDe.split(";")]
    .map((name): SearchName => ({ words: rawWords(name), main: rawWords(name.replace(/\(.*\)/, "")) }))
    .filter((name) => name.words.length > 0);
});
const MACEDONIAN_IN_LATIN = searchNames(latin, (name) => /[\u0400-\u04ff]/.test(name));

/** Shorter words in Latin letters are only read as whole Macedonian ones: "sole" is no "солени". */
const SHORT = 5;

/** How well a name fits the words searched for, best first; null when it does not. The name shown
 * counts before the food's other names, which the user does not see. */
function rank(
  { words: name, main }: SearchName,
  wanted: readonly string[],
  isShown: boolean,
  wholeOnly: ReadonlySet<string>,
): number | null {
  const begins = (word: string, w: string) => (wholeOnly.has(w) ? word === w : word.startsWith(w));
  if (name.join(" ") === wanted.join(" ")) return 0;
  if (!wanted.every((w) => name.some((word) => begins(word, w)))) return null;
  if (!wanted.some((w) => main.some((word) => begins(word, w)))) return null;
  const whole = wanted.every((w) => name.includes(w));
  return (isShown ? 1 : 3) + (whole ? 0 : 1);
}

/** Up to 5 foods with a name whose words start with the words searched for. First a food called
 * exactly that, then whole words in the name shown in `locale`, then beginnings of its words, then
 * the food's other names; the shortest name first among equals. Grams typed with the food are left
 * out. Latin letters that find nothing are read as Macedonian ("jajce", "grashok"). */
export function searchFoodTable(query: string, locale: Locale): TableFood[] {
  const { text } = splitGrams(query);
  if (locale === "de") {
    const german = search(text, GERMAN_NAMES, rawWords, locale);
    if (german.length > 0) return german;
    const found = search(text, NAMES, words, locale);
    if (found.length > 0) return found;
  } else {
    const found = search(text, NAMES, words, locale);
    if (found.length > 0) return found;
    const german = search(text, GERMAN_NAMES, rawWords, locale);
    if (german.length > 0) return german;
  }
  const short = latin(text).filter((word) => word.length < SHORT);
  return search(text, MACEDONIAN_IN_LATIN, latin, locale, new Set(short));
}

function search(
  query: string,
  names: readonly SearchName[][],
  split: (text: string) => string[],
  locale: Locale,
  whole: ReadonlySet<string> = NOT_A_BEGINNING,
): TableFood[] {
  const wanted = split(query);
  if (wanted.length === 0) return [];
  return FOOD_TABLE.flatMap((food, index) => {
    const shown = split(food.name[locale]).join(" ");
    const hits = names[index]!.flatMap((name) => {
      const tier = rank(name, wanted, name.words.join(" ") === shown, whole);
      return tier === null ? [] : [{ tier, length: name.words.length }];
    }).sort((a, b) => a.tier - b.tier || a.length - b.length);
    if (!hits[0]) return [];
    const tier = food.id === SEMI_SKIMMED_MILK && LOW_FAT.test(query) ? -1 : hits[0].tier;
    return [{ index, tier, length: hits[0].length }];
  })
    .sort((a, b) => a.tier - b.tier || a.length - b.length || a.index - b.index)
    .slice(0, 5)
    .map(({ index }) => FOOD_TABLE[index]!);
}
