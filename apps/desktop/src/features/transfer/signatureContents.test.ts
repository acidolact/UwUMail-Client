import { describe, expect, it } from "vitest";
import { cleanSignatureHtml } from "@/lib/signatures";
import { foreignHtml } from "@/lib/safeHtml";
import { signatureContents } from "./signatureContents";

const PICTURE = "data:image/png;base64,AAAA";

/** Every text and every attribute value in `html`, templates included. */
function everything(html: string): string[] {
  const found: string[] = [];
  const read = (node: Node) => {
    if (node instanceof Text) found.push(node.data);
    if (node instanceof Element) found.push(...[...node.attributes].map((each) => each.value));
    (node instanceof HTMLTemplateElement ? node.content : node).childNodes.forEach(read);
  };
  new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body.childNodes.forEach(read);
  return found;
}

describe("signatureContents", () => {
  it.each([
    ["the hidden attribute", "<p hidden>secret</p>"],
    ["hidden until found", '<div hidden="until-found">secret</div>'],
    ["a closed details", "<details><summary>more</summary>secret</details>"],
    ["a closed dialog", "<dialog>secret</dialog>"],
    ["a popover", '<div popover="manual">secret</div>'],
    ["a template", "<template><div><template><p>secret</p></template></div></template>"],
    ["a list of suggestions", "<datalist><option>secret</option></datalist>"],
    ["the stand-in of a canvas", "<canvas>secret</canvas>"],
    ["running text", '<marquee scrollamount="0" width="1">secret</marquee>'],
    ["a style", '<p style="display:none">secret</p>'],
    ["a white tiny font", '<font color="white" size="1">secret</font>'],
    ["nested small text", `${"<small>".repeat(20)}secret${"</small>".repeat(20)}`],
    ["a cell of no width", '<table width="0" cellpadding="9999"><tr><td width="0">secret</td></tr></table>'],
  ])("reads the text behind %s", (_, html) => {
    expect(signatureContents(html).text).toContain("secret");
  });

  it("keeps words together and lines apart", () => {
    const html = "<p>Kind <b>re</b><i>gards</i><br>\n   Miku  </p><div>Studio<div>Room 1</div></div>";
    expect(signatureContents(html).text).toEqual(["Kind regards", "Miku", "Studio", "Room 1"]);
  });

  it("names what the attributes say, also of pictures that aren't shown", () => {
    const html =
      `<img src="${PICTURE}" alt="Logo" title="Tip" width="0"><img src="cid:logo" alt="Unseen">` +
      '<p aria-label="Label" data-note="Note">text</p><optgroup label="Group"></optgroup>';
    expect(signatureContents(html).text).toEqual([
      "text",
      "alt: Logo",
      "title: Tip",
      "alt: Unseen",
      "aria-label: Label",
      "data-note: Note",
      "label: Group",
    ]);
  });

  it("leaves out how things look and the pictures themselves", () => {
    const html =
      `<table border="1" bgcolor="red"><tr><td colspan="2" valign="top"><font face="serif" color="red" size="2">a</font>` +
      `</td></tr></table><img src="${PICTURE}" width="20" height="20" align="left">`;
    expect(signatureContents(html)).toEqual({ text: ["a"], links: [] });
  });

  it("names where every link leads, each once and with special characters written out", () => {
    const html =
      '<p><a href="https://bücher.example/a b">shop</a> <a href="https://bücher.example/a b">again</a> ' +
      '<a href="https://example.com/unseen"></a><a href="mailto:a@example.org">mail</a></p>' +
      '<template><a href="https://example.com/template">t</a></template>' +
      '<map name="m"><area href="https://example.com/area" alt="area"></map>';
    expect(signatureContents(html).links).toEqual([
      "https://xn--bcher-kva.example/a%20b",
      "https://example.com/unseen",
      "mailto:a@example.org",
      "https://example.com/template",
      "https://example.com/area",
    ]);
  });

  it("writes characters that show as nothing as their numbers", () => {
    const tagged = String.fromCodePoint(0xe0073);
    const html = `<p>a\u200bb\u202ec\u00add\u0001e\ufeff${tagged}</p><p title="\u2066">\u3164</p>`;
    expect(signatureContents(html).text).toEqual([
      "a[U+200B]b[U+202E]c[U+00AD]d[U+0001]e[U+FEFF][U+E0073]",
      "[U+3164]",
      "title: [U+2066]",
    ]);
  });

  it("writes them as their numbers in the names of attributes too", () => {
    expect(signatureContents('<p data-a\u202eb\u200b="x">t</p>').text).toEqual(["t", "data-a[U+202E]b[U+200B]: x"]);
  });

  it("names a change of direction, but not the ordinary left to right", () => {
    const html =
      '<details><summary>s</summary><bdo dir="rtl">001 RUE</bdo></details><p dir="LTR">a</p><p dir="auto">b</p>';
    expect(signatureContents(html).text).toEqual(["s", "001 RUE", "a", "b", "dir: rtl", "dir: auto"]);
  });

  it("leaves what emoji are joined with", () => {
    const emoji = "\u{1f469}\u200d\u{1f4bb} \u2764\ufe0f";
    expect(signatureContents(`<p>${emoji}</p>`).text).toEqual([emoji]);
  });

  it("misses no text and no attribute of what is saved or sent", () => {
    const html =
      '<div title="w1" abbr="w2">w3<details name="w4"><summary>w5</summary><template><img alt="w6">w7</template></details>' +
      '<table summary="w8"><caption>w9</caption><tr><th abbr="w10">w11</th></tr></table>' +
      '<ol start="12"><li value="13">w14</li></ol><q cite="w15">w16</q><meter value="1">w17</meter></div>';
    for (const reaches of [foreignHtml(html), cleanSignatureHtml(html)]) {
      const read = signatureContents(html).text.join("\n");
      for (const each of everything(reaches)) expect(read).toContain(each);
    }
  });
});
