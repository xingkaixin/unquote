import { readFile } from "node:fs/promises";
import { optimize } from "svgo";
import type { Plugin } from "vite";

const solidSvgQuery = "?solid";

const solidSvgSuffix = ".svg?solid";

const syntheticSuffix = ".solid-svg.tsx";

export const solidSvg = (): Plugin => ({
  name: "unquote-solid-svg",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!source.endsWith(solidSvgSuffix)) {
      return null;
    }

    const barePath = source.slice(0, -solidSvgQuery.length);
    const resolved = await this.resolve(barePath, importer, { ...options, skipSelf: true });
    if (!resolved) {
      return null;
    }

    // Avoid a `\0` prefix so `@solidjs/vite-plugin` still compiles the generated TSX.
    return `${resolved.id}${syntheticSuffix}`;
  },
  async load(id) {
    if (!id.endsWith(syntheticSuffix)) {
      return null;
    }

    const filePath = id.slice(0, -syntheticSuffix.length);
    const rawSvg = await readFile(filePath, "utf8");
    const { data } = optimize(rawSvg, {
      path: filePath,
      plugins: ["preset-default", "removeXMLNS"],
    });
    const jsxSvg = data.replace(/<svg\b([^>]*)>/, "<svg$1 {...props}>");

    return `import type { JSX } from "@solidjs/web";
export default function SvgIcon(props: JSX.SvgSVGAttributes<SVGSVGElement>) {
  return ${jsxSvg};
}
`;
  },
});
