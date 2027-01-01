const offset = 330 * 60000;
export function indiaDay(date = new Date()) {
  return new Date(date.getTime() + offset).toISOString().slice(0, 10);
}
export function fiscalYearFor(date = new Date()) {
  const day = indiaDay(date);
  const y = Number(day.slice(0, 4)) - (day.slice(5, 7) < "04" ? 1 : 0);
  return y + "-" + String(y + 1).slice(-2);
}
export function boundary(value: string | Date, end = false) {
  if (value instanceof Date) return value;
  return new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + (end ? "T23:59:59.999" : "T00:00:00") + "+05:30" : value,
  );
}
export function months(fiscalYear: string) {
  const year = Number(fiscalYear.slice(0, 4));
  if (
    !/^\d{4}-\d{2}$/.test(fiscalYear) ||
    year < 1900 ||
    year > 9998 ||
    String(year + 1).slice(-2) !== fiscalYear.slice(-2)
  )
    throw new Error("Invalid financial year");
  return Array.from({ length: 12 }, (_, i) => {
    const startDate = new Date(Date.UTC(year, i + 3, 1) - offset);
    const endDate = new Date(Date.UTC(year, i + 4, 1) - offset - 1);
    return {
      fiscalYear,
      periodName: startDate.toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      }),
      startDate,
      endDate,
    };
  });
}
