import tokens from "../../docs/design-system/tokens.json";
import { generate } from "./generate.ts";

const { themeCss, tokensTs } = generate(tokens);
await Bun.write(`${import.meta.dir}/theme.css`, themeCss);
await Bun.write(`${import.meta.dir}/tokens.ts`, tokensTs);
