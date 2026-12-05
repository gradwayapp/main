// Reads and writes campus.json line by line, so a save changes only the lines that were edited
// (the file keeps its own layout, and numbers like 3.0 stay as written). If the file ever stops
// following its usual layout, it falls back to plain JSON with two-space indents.

const HEAD = '{\n  "Campuses": [\n';

/** Parses the file. Returns { campuses: [{ fields: [[key, rawValue]], value: {...} }], exact: bool, raw }. */
export function parseCampusFile(raw) {
  const data = JSON.parse(raw);
  const list = data.Campuses || data.campuses || [];
  const fallback = { campuses: list.map(c => ({ fields: Object.entries(c).map(([k, v]) => [k, JSON.stringify(v)]), value: { ...c } })), exact: false, raw, wrapperKey: data.Campuses ? "Campuses" : "campuses" };
  const newline = raw.endsWith("\n") ? "\n" : "";
  const tail = "\n]\n}" + newline;
  if (!raw.startsWith(HEAD) || !raw.endsWith(tail)) return fallback;
  const body = raw.slice(HEAD.length, raw.length - tail.length);
  const blocks = body.split("\n  },\n  {\n");
  if (!blocks[0].startsWith("  {\n") || !blocks.at(-1).endsWith("\n  }")) return fallback;
  blocks[0] = blocks[0].slice(4);
  blocks[blocks.length - 1] = blocks.at(-1).slice(0, -4);
  try {
    const campuses = blocks.map(block => {
      const fields = block.split(",\n").map(line => {
        const m = /^    ("(?:[^"\\]|\\.)*"): (.*)$/s.exec(line);
        if (!m) throw new Error("layout");
        JSON.parse(m[2]); // must be a whole value on its line
        return [JSON.parse(m[1]), m[2]];
      });
      return { fields, value: Object.fromEntries(fields.map(([k, v]) => [k, JSON.parse(v)])) };
    });
    const parsed = { campuses, exact: true, raw, newline, wrapperKey: "Campuses" };
    if (serializeCampusFile(parsed) !== raw || campuses.length !== list.length) return fallback;
    return parsed;
  } catch {
    return fallback;
  }
}

/** Writes the file back: unchanged fields keep their exact text. */
export function serializeCampusFile(parsed) {
  if (!parsed.exact) {
    return JSON.stringify({ [parsed.wrapperKey || "Campuses"]: parsed.campuses.map(c => c.value) }, null, 2) + "\n";
  }
  const block = c => "  {\n" + c.fields.map(([k, v]) => `    ${JSON.stringify(k)}: ${v}`).join(",\n") + "\n  }";
  return HEAD + parsed.campuses.map(block).join(",\n") + "\n]\n}" + (parsed.newline ?? "\n");
}

/** Sets one field of one campus (adds it at the end if new; undefined removes it). */
export function setField(campus, key, value) {
  const i = campus.fields.findIndex(([k]) => k === key);
  if (value === undefined) {
    if (i >= 0) campus.fields.splice(i, 1);
    delete campus.value[key];
    return;
  }
  const same = i >= 0 && JSON.stringify(JSON.parse(campus.fields[i][1])) === JSON.stringify(value);
  if (same) return; // keeps "3.0" as written when the number didn't change
  const text = JSON.stringify(value);
  if (i >= 0) campus.fields[i][1] = text; else campus.fields.push([key, text]);
  campus.value[key] = value;
}
