// SQL with its values apart: sql`select * from tasks where id = ${id}`. A piece of SQL can hold another
// (`${where}`), a list of values is passed as one array: `id = any(${ids}::int[])`. There is no way to
// put a text into the SQL itself except ident(), which takes names only.

const INT4_MAX = 2 ** 31 - 1;

export class Sql {
  constructor(readonly texts: readonly string[], readonly values: readonly unknown[]) {}

  /** The query as the driver takes it, with $1, $2 and so on. */
  build(): { text: string; values: unknown[] } {
    const text = this.texts.reduce((all, part, at) => {
      const value = this.values[at - 1];
      // a number too large for an integer column finds nothing, rather than failing on the column
      const cast = typeof value === "number" && Number.isInteger(value) && Math.abs(value) > INT4_MAX ? "::bigint" : "";
      return `${all}$${at}${cast}${part}`;
    });
    return { text, values: [...this.values] };
  }
}

export function sql(strings: TemplateStringsArray, ...values: unknown[]): Sql {
  const texts = [strings[0]];
  const held: unknown[] = [];
  values.forEach((value, at) => {
    if (value === undefined) throw new Error("undefined in SQL: write null, or leave the part out");
    if (value instanceof Sql) {
      texts[texts.length - 1] += value.texts[0];
      texts.push(...value.texts.slice(1));
      held.push(...value.values);
      texts[texts.length - 1] += strings[at + 1];
    } else {
      held.push(value);
      texts.push(strings[at + 1]);
    }
  });
  return new Sql(texts, held);
}

/** A table's or a column's name. */
export function ident(name: string): Sql {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error("not a name");
  return new Sql([`"${name}"`], []);
}

export function join(parts: readonly Sql[], between: string): Sql {
  return parts.reduce((all, part, at) => at ? sql`${all}${new Sql([between], [])}${part}` : part, new Sql([""], []));
}

export const and = (parts: readonly Sql[]): Sql => parts.length ? join(parts.map((p) => sql`(${p})`), " and ") : sql`true`;
