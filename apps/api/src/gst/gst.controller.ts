import { Body, Controller, Get, Headers, HttpCode, Post, Query, Res } from '@nestjs/common';
import { appContract } from '@pos/contracts';
import archiver from 'archiver';
import type { ServerResponse } from 'http';
import { gstr1OfflineCsvs } from './gstr1-offline';
import { requireAdminSession, RequestHeaders } from '../common/request-session';
import { type Parsed, ZodValidationPipe } from '../validation/zod-validation.pipe';
import { GstService } from './gst.service';

@Controller()
export class GstController {
  constructor(private readonly gst: GstService) {}

  @Get('/gst/gstins')
  gstins(@Headers() headers: RequestHeaders) {
    requireAdminSession(headers);
    return this.gst.listGstins();
  }

  @Get('/gst/filings')
  filings(
    @Query(new ZodValidationPipe(appContract.gst.filings.query)) query: Parsed<typeof appContract.gst.filings.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.listFilings(query.gstin);
  }

  @Post('/gst/filings')
  markFiled(
    @Body(new ZodValidationPipe(appContract.gst.markFiled.body)) body: Parsed<typeof appContract.gst.markFiled.body>,
    @Headers() headers: RequestHeaders
  ) {
    return this.gst.markFiled(requireAdminSession(headers), body.gstin, body.from, body.to, body.returnType);
  }

  @Post('/gst/filings/unmark')
  @HttpCode(200)
  unmarkFiled(
    @Body(new ZodValidationPipe(appContract.gst.unmarkFiled.body)) body: Parsed<typeof appContract.gst.unmarkFiled.body>,
    @Headers() headers: RequestHeaders
  ) {
    return this.gst.unmarkFiled(requireAdminSession(headers), body.gstin, body.period, body.returnType);
  }

  @Get('/gst/gstr1')
  gstr1(
    @Query(new ZodValidationPipe(appContract.gst.gstr1.query)) query: Parsed<typeof appContract.gst.gstr1.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr1(query.gstin, query.from, query.to);
  }

  /**
   * The same GSTR-1 as CSV files for the GST Offline Tool, one per section, in a zip with a
   * READ-ME listing the checks the JSON screen shows.
   */
  @Get('/gst/gstr1-offline.zip')
  async gstr1Offline(
    @Query(new ZodValidationPipe(appContract.gst.gstr1.query)) query: Parsed<typeof appContract.gst.gstr1.query>,
    @Headers() headers: RequestHeaders,
    @Res() res: ServerResponse
  ) {
    requireAdminSession(headers);
    const built = await this.gst.gstr1(query.gstin, query.from, query.to);
    const files = gstr1OfflineCsvs(built.json);
    const readMe = [
      `GSTR-1 for ${query.gstin}, ${query.from}${query.to === query.from ? '' : ` to ${query.to}`}, as CSV files for the GST Offline Tool.`,
      '',
      'In the Offline Tool: New return (GSTR-1, this GSTIN and period), then for each file choose its section and Import CSV.',
      'The tool works out the tax from each rate and taxable value; compare its totals with the GST Returns screen before you upload.',
      '',
      ...(files.length > 0 ? files.map((file) => `${file.name}: ${file.rows} row(s)`) : ['Nothing to report for this period.']),
      ...(built.problems.length > 0 ? ['', 'Checks:', ...built.problems.map((problem) => `${problem.severity === 'error' ? 'ERROR' : 'Warning'}: ${problem.message}`)] : [])
    ].join('\r\n');
    const archive = archiver('zip', { zlib: { level: 6 } });
    const chunks: Buffer[] = [];
    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise<void>((resolve, reject) => {
      archive.on('end', resolve);
      archive.on('error', reject);
    });
    for (const file of files) archive.append(file.csv, { name: file.name });
    archive.append(readMe + '\r\n', { name: 'READ-ME.txt' });
    await archive.finalize();
    await done;
    const period = query.to === query.from ? query.from : `${query.from}_${query.to}`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="GSTR1_offline_${query.gstin}_${period}.zip"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.end(Buffer.concat(chunks));
  }

  @Get('/gst/iff')
  iff(
    @Query(new ZodValidationPipe(appContract.gst.iff.query)) query: Parsed<typeof appContract.gst.iff.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.iff(query.gstin, query.month);
  }

  @Get('/gst/gstr3b')
  gstr3b(
    @Query(new ZodValidationPipe(appContract.gst.gstr3b.query)) query: Parsed<typeof appContract.gst.gstr3b.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr3b(query.gstin, query.from, query.to);
  }

  @Get('/gst/cmp08')
  cmp08(
    @Query(new ZodValidationPipe(appContract.gst.cmp08.query)) query: Parsed<typeof appContract.gst.cmp08.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.cmp08(query.gstin, query.from, query.to);
  }

  @Get('/gst/gstr9')
  gstr9(
    @Query(new ZodValidationPipe(appContract.gst.gstr9.query)) query: Parsed<typeof appContract.gst.gstr9.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr9(query.gstin, query.fy);
  }

  @Get('/gst/gstr4')
  gstr4(
    @Query(new ZodValidationPipe(appContract.gst.gstr4.query)) query: Parsed<typeof appContract.gst.gstr4.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr4(query.gstin, query.fy);
  }
}
