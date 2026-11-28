// What a received signature brings along, spelled out as plain text for the list of signatures:
// its text and what its attributes say, however any of it is hidden (`hidden`, `<details>`, a
// colour, a size of nothing, a place out of sight), and where its links lead. It reads the HTML as
// it gets saved and changes nothing about it.

import { foreignHtml } from "@/lib/safeHtml";

export interface SignatureContents {
  /** The text line by line, then every attribute that may be read, as `name: value`. */
  text: string[];
  /** The address of every link, each once. */
  links: string[];
}

/** Elements whose text runs on in the line around them; any other one starts and ends a line. */
const INLINE = new Set(
  "a abbr acronym b bdi bdo big cite code del dfn em font i ins kbd mark nobr q s samp small span strike strong sub sup time tt u var wbr".split(
    " ",
  ),
);

/**
 * Attributes that only say how something looks: nobody gets to read their values. `dir` is not one
 * of them, as it can turn the order text is shown in.
 */
const LOOKS = new Set(
  "align bgcolor border cellpadding cellspacing color colspan face height hidden rowspan size valign width".split(" "),
);

/** Attributes that hold a picture. */
const PICTURES = new Set(["src", "background", "poster"]);

/** What shows as nothing, except the joiners and variation selectors of emoji and ordinary line breaks. */
const UNSEEN = /(?!\u200c|\u200d|\ufe0e|\ufe0f|[\t\n\f\r])[\p{Cc}\p{Default_Ignorable_Code_Point}\ufff9-\ufffb]/gu;

/** One line of `text`: every character that shows as nothing written as its number, so it gets seen. */
function spelledOut(text: string): string {
  return text
    .replace(UNSEEN, (found) => `[U+${found.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`)
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether an attribute's value is left out. A `dir` of left to right is what mail programs write anyway. */
function onlyLooks(name: string, value: string): boolean {
  if (name === "dir") return value.toLowerCase() === "ltr";
  return LOOKS.has(name) || PICTURES.has(name);
}

/** An address as it is opened: special characters written out, so none passes for another. */
function openedAddress(href: string): string {
  try {
    return new URL(href).href;
  } catch {
    return spelledOut(href);
  }
}

/** All of a received signature as it gets saved, in plain text. */
export function signatureContents(html: string): SignatureContents {
  const doc = new DOMParser().parseFromString(`<body>${foreignHtml(html)}</body>`, "text/html");
  const lines: string[] = [];
  const attributes: string[] = [];
  const links = new Set<string>();
  let line = "";
  const endLine = () => {
    const done = spelledOut(line);
    if (done) lines.push(done);
    line = "";
  };
  const read = (node: Node) => {
    if (node instanceof Text) line += node.data;
    if (!(node instanceof Element)) return;
    for (const { name, value } of node.attributes) {
      if (name === "href") {
        const address = openedAddress(value);
        if (address) links.add(address);
      } else if (!onlyLooks(name, value)) {
        // A name may hold characters that show as nothing too, as that of a `data-` attribute.
        const said = spelledOut(value);
        if (said) attributes.push(`${spelledOut(name)}: ${said}`);
      }
    }
    const inline = INLINE.has(node.localName);
    if (!inline) endLine();
    // What is in a template is not among its children.
    const inside = node instanceof HTMLTemplateElement ? node.content : node;
    inside.childNodes.forEach(read);
    if (!inline) endLine();
  };
  doc.body.childNodes.forEach(read);
  endLine();
  return { text: [...lines, ...attributes], links: [...links] };
}
