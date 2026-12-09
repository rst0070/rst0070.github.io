import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'

/**
 * One llama-swap round: `text` pieces, then a tool call, then `textAfterTool`
 * pieces, then (after `holdMs`) the end of the round. `status` answers that
 * HTTP status instead of a stream.
 */
export interface Reply {
    delayMs?: number
    status?: number
    text?: string[]
    tool?: { name: string, args: unknown }
    textAfterTool?: string[]
    holdMs?: number
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A fake llama-swap: a local server speaking the OpenAI streaming format, answering from `script`. */
export class LlmStub {
    readonly requests: unknown[] = []
    /** When each round ended (`Date.now()`), in request order. */
    readonly roundEnds: number[] = []
    /** Resolves when a connection closed before its answer was complete. */
    readonly cutOff: Promise<void>
    private markCutOff: () => void = () => {}
    private readonly server: Server

    constructor(private readonly script: (index: number) => Reply) {
        this.cutOff = new Promise<void>((resolve) => { this.markCutOff = resolve })
        this.server = createServer((request, response) => void this.handle(request, response))
    }

    async listen(): Promise<number> {
        await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
        return (this.server.address() as AddressInfo).port
    }

    close(): Promise<void> {
        this.server.closeAllConnections()
        return new Promise((resolve) => this.server.close(() => resolve()))
    }

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        response.on('close', () => { if (!response.writableFinished) this.markCutOff() })
        let body = ''
        for await (const chunk of request) body += String(chunk)
        const reply = this.script(this.requests.push(JSON.parse(body)) - 1)
        await sleep(reply.delayMs ?? 0)
        if (response.destroyed) return
        if (reply.status !== undefined) {
            response.writeHead(reply.status)
            response.end('down')
            return
        }
        const event = (data: unknown) => response.write(`data: ${JSON.stringify(data)}\n\n`)
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        const pieces = (list: string[] = []) => { for (const content of list) event({ choices: [{ delta: { content } }] }) }
        pieces(reply.text)
        if (reply.tool) {
            event({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) } }] } }] })
        }
        pieces(reply.textAfterTool)
        await sleep(reply.holdMs ?? 0)
        event({ choices: [{ delta: {}, finish_reason: reply.tool ? 'tool_calls' : 'stop' }] })
        this.roundEnds.push(Date.now())
        response.end('data: [DONE]\n\n')
    }
}
