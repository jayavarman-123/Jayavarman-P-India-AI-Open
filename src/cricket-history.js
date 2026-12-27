import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { archiveSource } from './international-scorecards.js';
import { answerInternationalMatch } from './international-ask.js';
import { competitionName, eventTitle, formats } from './cricket-competitions.js';
import worldCupWinners from './reference/world-cup-winners.json' with { type: 'json' };
import tournamentLeaders from './reference/cricket-tournament-leaders.json' with { type: 'json' };
import t20WorldCupAwards from './reference/t20-world-cup-awards.json' with { type: 'json' };
import odiTournamentAwards from './reference/odi-tournament-awards.json' with { type: 'json' };

const snapshots = new Map();
const tournamentAwards = { ...odiTournamentAwards, 't20-world-cup': t20WorldCupAwards };
const yearPattern = /\b(?:19|20)\d{2}\b/g;
const resultPattern = /\b(?:won|win|winner|champions?|result|beat|margin)\b/;
const runsPattern = /\b(?:(?:top|leading|highest) (?:\d+ )?(?:run[ -])?scorers?|top batters?|most runs|leading batters?)\b/;
const wicketsPattern = /\b(?:most wickets|(?:top|leading) (?:\d+ )?(?:wicket[ -]takers?|bowlers?))\b/;
const opponentPattern = /\b(?:vs|versus|against)\b/;
const nationalAliases = {
  afghanistan: ['afg'],
  australia: ['aus', 'aussies'],
  bangladesh: ['ban'],
  england: ['eng'],
  india: ['ind'],
  'new zealand': ['nz', 'nzl', 'black caps', 'white ferns'],
  pakistan: ['pak'],
  'south africa': ['sa', 'rsa', 'proteas'],
  'sri lanka': ['sl'],
  'united states of america': ['usa', 'united states'],
  'united arab emirates': ['uae'],
  'papua new guinea': ['png'],
  'west indies': ['wi', 'windies'],
};
const clean = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text, name) => (' ' + clean(text) + ' ').includes(' ' + clean(name) + ' ');
const teamNamed = (query, team) => [team, ...(nationalAliases[team.toLowerCase()] ?? [])].some(name => contains(query, name));

function tournamentAwardAnswer(question) {
  const query = clean(question).replace(/\bt20i?\s*(?:wc|worldcup)s?\b/g, 't20 world cup')
    .replace(/\b(?:wc|worldcup)\b/g, 'world cup');
  const event = competitionName(query);
  const tournament = tournamentAwards[event];
  if (!tournament || /\bu\s?19\b/.test(query)) return null;
  const isTournament = /\b(?:(?:players?|man|woman) of (?:the )?(?:tournament|series)|most valuable players?|mvp|pott)\b/.test(query);
  const isFinal = !isTournament && /\bfinals?\b/.test(query) &&
    /\b(?:players?|man|woman) of (?:the )?(?:finals?|match)\b/.test(query) &&
    !/\b(?:semi|quarter)[ -]?finals?\b/.test(query);
  if (!isTournament && !isFinal) return null;
  const label = isFinal ? 'Player of the Match' : 'Player of the Tournament';
  if (/\b(?:next|(?:will|would) (?:be|win|get|become)|predict\w*|odds)\b/.test(query)) {
    return { answer: 'I can only report ' + label + ' awards that have been announced.' };
  }
  if (/\b(?:why|how many|how often|who (?:has )?won (?:the )?most)\b/.test(query)) return null;
  const women = /\bwomen(?:s|[’']s)?\b/.test(question);
  const men = /\bmen(?:s|[’']s)?\b/.test(question);
  const divisions = women ? (men ? ['mens', 'womens'] : ['womens']) : ['mens'];
  if (isFinal && divisions.some(division => !tournament[division]?.finals)) return null;
  const years = [...new Set(query.match(yearPattern))];
  const range = /\b((?:19|20)\d{2})\s*(?:to|through|[-–—])\s*((?:19|20)\d{2})\b/.exec(question);
  const list = /\b(?:all|every|list|history|past|players of)\b/.test(query);
  const rows = divisions.flatMap(division => {
    const group = tournament[division];
    const awards = (isFinal ? group?.finals : group?.awards) ?? {};
    const notAwarded = isFinal ? [] : group?.notAwarded ?? [];
    const editions = Object.keys(awards);
    const requestedYears = range ? editions.filter(year => year >= range[1] && year <= range[2]) : years;
    const selected = range || requestedYears.length ? requestedYears : (list ? editions : editions.slice(-1));
    const title = eventTitle(event, division, event === 't20-world-cup' ? 't20i' : 'odi') + (isFinal ? ' final' : '');
    return selected.map(year => ({
      year, title, award: awards[year], source: awards[year]?.source ?? group?.source, notAwarded: notAwarded.includes(year),
    }));
  });
  if (!rows.length) return { answer: 'No ' + label + ' records were found for that tournament and date range.' };
  const sources = new Set();
  const lines = rows.map(({ year, title, award, source, notAwarded }) => {
    const edition = year + ' ' + title;
    if (source && (award || notAwarded)) sources.add(source);
    if (notAwarded) return 'The ' + label + ' award was not given at the ' + edition + '.';
    if (!award) return 'No ' + label + ' is recorded for the ' + edition + '.';
    const recipient = award.player + ' (' + award.team + ')';
    return rows.length === 1 ? recipient + ' was ' + label + ' at the ' + edition + '.' :
      edition + ' — ' + recipient;
  });
  return { answer: lines.join('\n'), citations: [...sources].map(url => ({ name: 'Tournament award record', url })) };
}

function getSnapshot(format) {
  if (!snapshots.has(format)) {
    const file = new URL('./reference/cricket-history-' + format + '.json.gz', import.meta.url);
    const snapshot = JSON.parse(gunzipSync(readFileSync(file)));
    snapshot.years = new Map();
    snapshot.teams = new Set();
    for (const row of snapshot.matches) {
      const year = row[0].slice(0, 4);
      if (!snapshot.years.has(year)) snapshot.years.set(year, []);
      snapshot.years.get(year).push(row);
      snapshot.teams.add(row[2]);
      snapshot.teams.add(row[3]);
    }
    snapshots.set(format, snapshot);
  }
  return snapshots.get(format);
}

function matchData(row) {
  const [, , home, away, result, venue, playerOfMatch, toss, innings] = row;
  const teams = [home, away];
  const scorecard = innings.map(([side, runs, wickets, overs, extras, superOver, batters, bowlers]) => ({
    team: teams[side], runs, wickets, overs, extras, superOver,
    batters: batters.map(([name, runs, balls, fours, sixes, dismissal]) => ({ name, runs, balls, fours, sixes, dismissal })),
    bowlers: bowlers.map(([name, wickets, runs, overs, balls]) => ({ name, wickets, runs, overs, balls })),
  }));
  return { teams, result, venue, playerOfMatch, toss, status: 'completed', scorecard, score: scorecard };
}

const reply = answer => ({ answer, citations: [archiveSource] });
const displayDate = date => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric',
}).format(new Date(date + 'T00:00:00Z'));

function headToHeadAnswer(query, division, requestedFormat, event) {
  const sourceFormats = requestedFormat ? [requestedFormat] : Object.keys(formats);
  const archives = sourceFormats.map(getSnapshot);
  const teams = [...new Set(archives.flatMap(snapshot => [...snapshot.teams]))].filter(team => teamNamed(query, team));
  if (teams.length !== 2) return { answer: 'Name two national teams from the selected match archive for a head-to-head record.' };
  const years = [...new Set(query.match(yearPattern))];
  const period = query.replace(/\bbetween (\d{4}) and (\d{4})\b/g, '$1 to $2');
  const range = /\b((?:19|20)\d{2})\s*(?:to|through|[-–—])\s*((?:19|20)\d{2})\b/.exec(period);
  const from = range?.[1] ?? /\b(?:since|from)\s+((?:19|20)\d{2})\b/.exec(query)?.[1];
  const to = range?.[2] ?? /\b(?:through|until)\s+((?:19|20)\d{2})\b/.exec(query)?.[1];
  const before = /\bbefore\s+((?:19|20)\d{2})\b/.exec(query)?.[1];
  const after = /\bafter\s+((?:19|20)\d{2})\b/.exec(query)?.[1];
  const rows = archives.flatMap(snapshot => snapshot.matches.filter(row => {
    const year = row[0].slice(0, 4);
    const inPeriod = from || to || before || after ?
      (!from || year >= from) && (!to || year <= to) && (!before || year < before) && (!after || year > after) :
      !years.length || years.includes(year);
    return inPeriod && row[1] === division && teams.includes(row[2]) && teams.includes(row[3]) &&
      (!event || row[9] === event);
  })).sort((a, b) => a[0].localeCompare(b[0]));
  if (!rows.length) return reply('No archived matches match those teams, dates and format.');

  const outcomes = rows.map(row => row[4]);
  const wins = teams.map(team => outcomes.filter(result => result === team + ' won' || result.startsWith(team + ' won ')).length);
  const other = ['Match drawn', 'Match tied', 'No result', 'Match abandoned'].map(outcome =>
    outcomes.filter(result => result === outcome).length);
  const title = (division === 'womens' ? 'Women’s ' : 'Men’s ') +
    (requestedFormat ? formats[requestedFormat] : 'international cricket');
  const firstDate = rows[0][0];
  const lastDate = rows.at(-1)[0];
  const dates = firstDate === lastDate ? firstDate : firstDate + ' to ' + lastDate;
  return reply(teams.join(' vs ') + ' · ' + title + '\n' +
    rows.length + (rows.length === 1 ? ' archived match' : ' archived matches') + ' (' + dates + ')\n' +
    teams.map((team, index) => team + ' wins: ' + wins[index]).join(' · ') + '\n' +
    'Draws: ' + other[0] + ' · Ties: ' + other[1] + ' · No result or abandoned: ' + (other[2] + other[3]));
}

function matchAnswer(row, query, format, event, final = false) {
  const match = matchData(row);
  const title = event ? eventTitle(event, row[1], format) : (row[1] === 'womens' ? 'Women’s ' : 'Men’s ') + formats[format];
  const opening = title + (final ? ' final' : '') + ' · ' + displayDate(row[0]) + ' · ' + match.teams.join(' vs ');
  const subject = query.replace(/\b(?:world cups?|champions trophy|asia cup|world test championship|wtc)\b/g, ' ');
  if (/\b(?:squads?|bench|line[ -]?ups?|head coach|playing (?:xi|11|eleven)|career|retire\w*|birthday)\b/.test(subject)) return null;
  let detail = /\bscorecard\b/.test(subject) ? answerInternationalMatch('score', match, []) :
    answerInternationalMatch(subject, match, []);
  if (!detail && runsPattern.test(subject)) detail = answerInternationalMatch('top scorer', match, []);
  if (!detail && wicketsPattern.test(subject)) detail = answerInternationalMatch('most wickets', match, []);
  if (!detail && /\b(?:scorecard|score|scoreboard)\b/.test(subject) &&
      !/\b(?:how many runs|did .* score|batting)\b/.test(subject)) detail = answerInternationalMatch('score', match, []);
  if (detail && detail !== match.result) {
    return reply(opening + '\n' + detail + (/[.?!]$/.test(detail) ? '' : '.'));
  }
  if (!resultPattern.test(query) && !/\bfinal\b/.test(query)) return null;
  return reply(opening + '\n' + match.result + (/[.?!]$/.test(match.result) ? '' : '.'));
}

function publishedWinner(query, year, division) {
  if (!/\b(?:won|winner|champions?)\b/.test(query) ||
      /\b(?:score|margin|toss|place|venue|by how|wickets|runs|semi[ -]?finals?)\b/.test(query) || opponentPattern.test(query)) return null;
  const { winners, source } = worldCupWinners[division];
  const team = winners[year];
  return team ? {
    answer: team + ' won the ' + year + ' ' + eventTitle('world-cup', division, 'odi') + '.',
    citations: [{ name: 'ICC World Cup history', url: source }],
  } : null;
}

function editionAnswer(query, year, event, division, requestedFormat) {
  const candidates = event === 'asia-cup' ? ['odi', 't20i'] :
    [event === 't20-world-cup' ? 't20i' : event === 'wtc' ? 'test' : 'odi'];
  const eligible = candidates.filter(format => !requestedFormat || requestedFormat === format);
  if (!eligible.length || /\b(?:semi[ -]?finals?|quarter[ -]?finals?)\b/.test(query)) return null;
  const final = /\bfinals?\b/.test(query);
  const leaders = runsPattern.test(query) ? 'runs' : wicketsPattern.test(query) ? 'wickets' : null;
  if (event !== 'wtc' && !final && leaders) {
    const amount = Math.min(10, Math.max(1, Number(query.match(/\btop\s+(\d+)\b/)?.[1] ?? 1)));
    const lines = figures => {
      const cutoff = figures[Math.min(amount, figures.length) - 1][1];
      return figures.filter(([, value]) => value >= cutoff).map(([name, value]) => name + ' — ' + value + ' ' + leaders).join('\n');
    };
    const official = tournamentLeaders[[year, division, event].join('/')];
    if (official?.[leaders]?.length >= amount) return {
      answer: year + ' ' + eventTitle(event, division, eligible[0]) + '\n' + lines(official[leaders]),
      citations: [{ name: 'ICC tournament statistics', url: official.source }],
    };
    const rows = eligible.flatMap(format => getSnapshot(format).series
      .filter(row => row[0] === year && row[1] === division && row[2] === event).map(row => [format, row]));
    if (rows.length !== 1) return null;
    const [[format, [, , , matches, runs, wickets]]] = rows;
    const figures = leaders === 'runs' ? runs : wickets;
    if (!figures.length) return null;
    return reply(year + ' ' + eventTitle(event, division, format) + ' · ' + matches + ' archived matches\n' +
      lines(figures));
  }
  const rows = eligible.flatMap(format => (getSnapshot(format).years.get(year) ?? [])
    .filter(row => row[1] === division && row[9] === event && /^final$/i.test(row[10] || row[11]))
    .map(row => [format, row]));
  if (rows.length !== 1) return event === 'world-cup' ? publishedWinner(query, year, division) : null;
  const [[format, row]] = rows;
  return matchAnswer(row, query, format, event, true);
}

export function answerCricketHistory(question) {
  const lower = question.toLowerCase();
  const award = tournamentAwardAnswer(lower);
  if (award) return award;
  const query = lower.replace(/\bwc\b/g, 'world cup');
  const requestedFormat = /\b(?:t20i?s?|twenty20)\b/.test(query) ? 't20i' :
    /\bodis?\b/.test(query) ? 'odi' : /\btests?\b/.test(query) ? 'test' : null;
  const division = /\bwomen(?:s|[’']s)?\b/.test(query) ? 'womens' : 'mens';
  const event = competitionName(query);
  if (/\b(?:head[ -]to[ -]head|h2h)\b/.test(query)) {
    if (/\b(?:next|will|predict\w*|odds)\b/.test(query)) return null;
    return headToHeadAnswer(query, division, requestedFormat, event);
  }
  const years = [...new Set(query.match(yearPattern))];
  if (years.length !== 1 || /\b(?:since|before|after|between|ever|all[ -]time|next|will|predict\w*|odds)\b/.test(query)) return null;
  const [year] = years;
  const opponents = opponentPattern.test(query);
  if (event && !opponents && (/\b(?:finals?|winner|won|champions?)\b/.test(query) || runsPattern.test(query) || wicketsPattern.test(query))) {
    return editionAnswer(query, year, event, division, requestedFormat);
  }
  if (!opponents ||
      !/\b(?:match|score|scorecard|result|won|beat|scor(?:ed|er)|wickets|toss|venue|runs|player of the match)\b/.test(query)) return null;
  const date = query.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const possibleFormats = requestedFormat ? [requestedFormat] : Object.keys(formats);
  const rows = possibleFormats.flatMap(format => {
    const snapshot = getSnapshot(format);
    const teams = [...snapshot.teams].filter(team => teamNamed(query, team));
    if (teams.length < 2) return [];
    return (snapshot.years.get(year) ?? []).filter(row => row[1] === division && teams.includes(row[2]) &&
      teams.includes(row[3]) && (!date || (row[0] <= date && (row[12] || row[0]) >= date)) &&
      (!event || row[9] === event) &&
      (!event || !/\bfinal\b/.test(query) || /^final$/i.test(row[10] || row[11]))).map(row => [format, row]);
  }).sort((a, b) => b[1][0].localeCompare(a[1][0]));
  if (!rows.length) return null;
  if (rows.length > 1) {
    return reply('I found ' + rows.length + ' matches. Include the date (YYYY-MM-DD) for a specific scorecard.\n' +
      rows.slice(0, 5).map(([format, row]) => row[0] + ' · ' + formats[format] + ' · ' + row[2] +
        ' vs ' + row[3] + ' · ' + row[4]).join('\n'));
  }
  const [[format, row]] = rows;
  return matchAnswer(row, query, format, event, Boolean(event && /^final$/i.test(row[10] || row[11])));
}
