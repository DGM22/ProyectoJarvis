import { BadRequestException, Injectable } from '@nestjs/common';
import type {
  RealtimeFunctionTool,
  Skill,
  ToolExecutionContext,
} from '../skill.interface';

export const END_CALL_TOOL = 'end_call';

/**
 * Colgar el timbre cuando la visita terminó ("ya me voy", "bye", "gracias,
 * es todo"). La skill solo valida; el puente del ESP32 ve la tool, deja que
 * Jarvis se despida y cuelga cuando la despedida terminó de sonar.
 */
@Injectable()
export class CallSkill implements Skill {
  readonly name = 'call';

  getTools(): RealtimeFunctionTool[] {
    return [
      {
        type: 'function',
        name: END_CALL_TOOL,
        description:
          'Doorbell only. Hang up the doorbell call when the conversation is over: the visitor says goodbye ("ya me voy", "bye", "adiós", "gracias, es todo"), walks away, or the matter is resolved (package left, message taken). After calling it say only a very short goodbye; the call hangs up when you finish.',
        parameters: {
          type: 'object',
          properties: {
            reason: {
              type: 'string',
              description:
                'Short reason in Spanish (e.g. "el visitante se despidió")',
            },
          },
        },
      },
    ];
  }

  supports(toolName: string): boolean {
    return toolName === END_CALL_TOOL;
  }

  async execute(
    toolName: string,
    _args: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<unknown> {
    if (toolName !== END_CALL_TOOL) {
      throw new Error(`Unsupported call tool: ${toolName}`);
    }
    if (context?.channel !== 'device' || context.mode !== 'doorbell') {
      throw new BadRequestException(
        'end_call is only available from the doorbell',
      );
    }
    return Promise.resolve({
      hangingUp: true,
      message:
        'La llamada se cuelga en cuanto termines de hablar. Si todavía no te despediste, despídete en una frase muy corta; si ya lo hiciste, no digas nada más.',
    });
  }
}
