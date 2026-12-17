// Official release and meeting schedules, copied from each publisher's own calendar page.
// This is a dated copy, not a feed. Anything not listed here is unknown, not "no event".
// Refresh: re-read the three source pages, replace the rows, update `retrievedOn`.
export const CALENDAR_SOURCES = {
  fomc: { name: "Federal Reserve", url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm" },
  ecb: { name: "European Central Bank", url: "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html" },
  blsCpi: { name: "U.S. Bureau of Labor Statistics", url: "https://www.bls.gov/schedule/news_release/cpi.htm" },
  blsJobs: { name: "U.S. Bureau of Labor Statistics", url: "https://www.bls.gov/schedule/news_release/empsit.htm" },
};
export const CALENDAR_RETRIEVED_ON = "2026-12-16";
const NYSE_URL = "https://www.nyse.com/markets/hours-calendars";
export const NYSE_RETRIEVED_ON = "2026-12-16";

const FOMC = [
  ["2026-01-28", "January 27-28"], ["2026-03-18", "March 17-18, with projections"], ["2026-04-29", "April 28-29"], ["2026-06-17", "June 16-17, with projections"],
  ["2026-07-29", "July 28-29"], ["2026-09-16", "September 15-16, with projections"], ["2026-10-28", "October 27-28"], ["2026-12-09", "December 8-9, with projections"],
  ["2027-01-27", "January 26-27"], ["2027-03-17", "March 16-17, with projections"], ["2027-04-28", "April 27-28"], ["2027-06-09", "June 8-9, with projections"],
  ["2027-07-28", "July 27-28"], ["2027-09-15", "September 14-15, with projections"], ["2027-10-27", "October 26-27, strategy meeting"], ["2027-11-17", "November 16-17, with projections"],
].map(([date, label]) => ({ date, title: "FOMC meeting, " + label, source: "fomc", note: "2027 dates are tentative until confirmed at the preceding meeting." }));

const ECB = ["2026-12-17", "2027-02-04", "2027-03-18", "2027-04-29", "2027-06-10", "2027-07-22", "2027-09-09", "2027-10-28", "2027-12-16"]
  .map((date) => ({ date, title: "ECB monetary policy meeting, press conference", source: "ecb" }));

const month = (name) => ({ Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" })[name];
const bls = (source, label, rows) => rows.map(([ref, day]) => ({
  date: day.slice(0, 4) + "-" + month(day.slice(5, 8)) + "-" + day.slice(9, 11), time: "08:30", zone: "America/New_York", title: label + ", " + ref, source,
}));

const CPI = bls("blsCpi", "US Consumer Price Index", [
  ["December 2026", "2027 Jan 13"], ["January 2027", "2027 Feb 11"], ["February 2027", "2027 Mar 10"], ["March 2027", "2027 Apr 13"], ["April 2027", "2027 May 12"],
  ["May 2027", "2027 Jun 10"], ["June 2027", "2027 Jul 14"], ["July 2027", "2027 Aug 11"], ["August 2027", "2027 Sep 14"], ["September 2027", "2027 Oct 14"],
  ["October 2027", "2027 Nov 10"], ["November 2027", "2027 Dec 10"],
]);
const JOBS = bls("blsJobs", "US Employment Situation", [
  ["December 2026", "2027 Jan 08"], ["January 2027", "2027 Feb 05"], ["February 2027", "2027 Mar 05"], ["March 2027", "2027 Apr 02"], ["April 2027", "2027 May 07"],
  ["May 2027", "2027 Jun 04"], ["June 2027", "2027 Jul 02"], ["July 2027", "2027 Aug 06"], ["August 2027", "2027 Sep 03"], ["September 2027", "2027 Oct 08"],
  ["October 2027", "2027 Nov 05"], ["November 2027", "2027 Dec 03"],
]);

export const CALENDAR_EVENTS = [...FOMC, ...ECB, ...CPI, ...JOBS].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));

/** Events on or after `fromDate` (YYYY-MM-DD). Also reports whether the copy still reaches that date. */
export function upcomingEvents(fromDate, { limit = 12, events = CALENDAR_EVENTS } = {}) {
  const list = events.filter((event) => event.date >= fromDate).slice(0, limit);
  const lastKnown = events.at(-1)?.date ?? null;
  return { list, lastKnown, coverageEnds: lastKnown !== null && fromDate > lastKnown };
}

// NYSE (and Nasdaq) full-day closures and 1:00 p.m. early closes, from the NYSE hours and calendars page.
export const NYSE_HOLIDAYS = {
  "2026-01-01": "New Year's Day", "2026-01-19": "Martin Luther King, Jr. Day", "2026-02-16": "Washington's Birthday", "2026-04-03": "Good Friday",
  "2026-05-25": "Memorial Day", "2026-06-19": "Juneteenth", "2026-07-03": "Independence Day (observed)", "2026-09-07": "Labor Day",
  "2026-11-26": "Thanksgiving Day", "2026-12-25": "Christmas Day",
  "2027-01-01": "New Year's Day", "2027-01-18": "Martin Luther King, Jr. Day", "2027-02-15": "Washington's Birthday", "2027-03-26": "Good Friday",
  "2027-05-31": "Memorial Day", "2027-06-18": "Juneteenth (observed)", "2027-07-05": "Independence Day (observed)", "2027-09-06": "Labor Day",
  "2027-11-25": "Thanksgiving Day", "2027-12-24": "Christmas Day (observed)",
};
export const NYSE_EARLY_CLOSES = { "2026-11-27": "13:00", "2026-12-24": "13:00", "2027-11-26": "13:00" };
export const HOLIDAY_COVERAGE = { XNYS: { from: "2026-01-01", to: "2027-12-31", url: NYSE_URL, retrievedOn: NYSE_RETRIEVED_ON } };
