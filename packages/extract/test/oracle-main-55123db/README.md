# Test-only oracle: main's extractor at 55123db

A verbatim copy of `packages/extract/src/{compile,rules,validate,claims,evidence-index,scope,text,derive,hidden-adjacency}.ts`
at commit 55123db (`git show 55123db:packages/extract/src/<file>.ts`). It is used ONLY by
`packages/extract/test/wp3-round5.prop.ts` to check that the candidate extractor is never more
definite than main on generated adversarial pages (integrator round-5 requirement). It is never
imported by runtime code. Do not edit; regenerate from git if main's baseline changes.
