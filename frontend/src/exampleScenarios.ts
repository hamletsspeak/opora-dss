// Precomputed from the supplier demo by runRobustMcdm. The integration test
// verifies all percentages against the same 2,000 scenarios with seed 42.
export const exampleScenarios = [
  {
    priority: "both",
    title: "Цена и срок",
    explanation:
      "Лидирует Дельта Партнёр с ценой 450–480 ₽ и доставкой за 6 дней.",
    ranking: [
      ["Дельта Партнёр", 33.1],
      ["Гамма Трейд", 26.65],
      ["ИП Бета Логистик", 20.9],
      ["ООО «АльфаСнаб»", 19.35],
    ],
  },
  {
    priority: "price",
    title: "Цена",
    explanation:
      "Когда цена важнее срока, чаще выигрывает ИП Бета Логистик с ценой 430–460 ₽.",
    ranking: [
      ["ИП Бета Логистик", 57.35],
      ["Дельта Партнёр", 37.25],
      ["ООО «АльфаСнаб»", 5.4],
      ["Гамма Трейд", 0],
    ],
  },
  {
    priority: "lead_time",
    title: "Срок",
    explanation: "Когда срок важнее цены, чаще выигрывает Гамма Трейд с доставкой за 3 дня.",
    ranking: [
      ["Гамма Трейд", 53.2],
      ["ООО «АльфаСнаб»", 29],
      ["Дельта Партнёр", 17.1],
      ["ИП Бета Логистик", 0.7],
    ],
  },
] as const;
