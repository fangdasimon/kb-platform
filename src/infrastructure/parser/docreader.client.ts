import { join } from 'node:path';

import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import type { DocumentParser, ParsedDocument, ParseDocumentInput } from './document-parser.port';

const PROTO_PATH = join(__dirname, 'proto', 'docreader.proto');
const READ_TIMEOUT_MS = 60_000;
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

// Proto copied unchanged from docreader 0.9.1 (S1 spike, commit 71c32af).

interface DocreaderGrpcPackage {
  docreader: {
    DocReader: new (
      address: string,
      credentials: grpc.ChannelCredentials,
      options?: grpc.ClientOptions,
    ) => DocreaderGrpcClient;
  };
}

interface DocreaderGrpcClient {
  Read(
    request: DocreaderReadRequest,
    options: grpc.CallOptions,
    callback: (error: grpc.ServiceError | null, response: DocreaderReadResponse) => void,
  ): void;
  close(): void;
}

interface DocreaderReadRequest {
  file_content: Buffer;
  file_name: string;
  file_type: string;
  config: { parser_engine: string };
  request_id: string;
}

interface DocreaderReadResponse {
  markdown_content?: string;
  image_refs?: unknown[];
  metadata?: Record<string, string>;
  error?: string;
}

@Injectable()
export class DocreaderClient implements DocumentParser, OnModuleDestroy {
  private readonly client: DocreaderGrpcClient;

  constructor(config: AppConfigService) {
    const definition = protoLoader.loadSync(PROTO_PATH, {
      keepCase: true,
      longs: String,
      enums: String,
      defaults: true,
      oneofs: true,
    });
    const loaded = grpc.loadPackageDefinition(definition) as unknown as DocreaderGrpcPackage;
    this.client = new loaded.docreader.DocReader(
      config.docreaderAddr,
      grpc.credentials.createInsecure(),
      {
        'grpc.max_send_message_length': MAX_MESSAGE_BYTES,
        'grpc.max_receive_message_length': MAX_MESSAGE_BYTES,
      },
    );
  }

  async parse(input: ParseDocumentInput): Promise<ParsedDocument> {
    if (input.buffer.length === 0) {
      throw new Error('Document buffer is empty');
    }
    if (!input.fileName || !input.fileType) {
      throw new Error('fileName and fileType are required');
    }

    const response = await new Promise<DocreaderReadResponse>((resolve, reject) => {
      this.client.Read(
        {
          file_content: input.buffer,
          file_name: input.fileName,
          file_type: input.fileType,
          config: { parser_engine: '' },
          request_id: input.requestId ?? 'kb-platform',
        },
        { deadline: Date.now() + READ_TIMEOUT_MS },
        (error, result) => {
          if (error) {
            reject(new Error(`docreader Read failed: ${error.message}`));
            return;
          }
          resolve(result);
        },
      );
    });

    if (response.error) {
      throw new Error(`docreader returned an error: ${response.error}`);
    }

    return {
      markdown: response.markdown_content ?? '',
      imageCount: response.image_refs?.length ?? 0,
      metadata: response.metadata ?? {},
    };
  }

  onModuleDestroy(): void {
    this.client.close();
  }
}
