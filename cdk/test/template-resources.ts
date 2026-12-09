import type { Template } from 'aws-cdk-lib/assertions';
import * as z from 'zod/mini';

const TemplateResources = z.record(
  z.string(),
  z.object({
    Type: z.string(),
    Condition: z.optional(z.string()),
    DependsOn: z.optional(z.array(z.string())),
    Properties: z.optional(z.looseObject({ Parameters: z.optional(z.record(z.string(), z.unknown())) })),
  }),
);

export function templateResources(template: Template) {
  return TemplateResources.parse(template.toJSON().Resources);
}
