// The shapes' test put into the code before.
import { readFileSync, writeFileSync } from 'node:fs';
const f = process.argv[2], s = readFileSync(f, 'utf8'), at = '    /// A file whose own name is as long as names go';
if (!s.includes(at)) throw new Error('its place is not there');
writeFileSync(f, s.replace(at, '    include!("links_shapes_tests.rs");\n    #[test]\n    fn the_shapes_before() {\n        shapes_reach_nobody();\n    }\n' + at));
