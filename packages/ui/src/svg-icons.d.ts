declare module "*.svg?solid" {
  import type { JSX } from "@solidjs/web";

  const SvgIcon: (props: JSX.SvgSVGAttributes<SVGSVGElement>) => JSX.Element;
  export default SvgIcon;
}
