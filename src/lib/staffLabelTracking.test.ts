import test from "node:test";
import assert from "node:assert/strict";
import { labelBarcode, readLabelTracking, validLabelOrderMatch } from "./staffLabelTracking";
import { staffPdfBarcodeColumn } from "./staffPdfCsv";
const word=(str:string,x=0,y=100)=>({str,width:str.length*5,transform:[10,0,0,10,x,y]});
test("rastreios são exatos, conservam zeros, espaços internos e separadores",()=>{
  assert.equal(labelBarcode("  br001-23 "),"BR001-23");
  assert.notEqual(labelBarcode("00123"),labelBarcode("123"));
  assert.notEqual(labelBarcode("BR12 34"),labelBarcode("BR1234"));
  assert.equal(labelBarcode(""),"");
  assert.equal(labelBarcode("BR\n123"),"");
  assert.equal(labelBarcode("x".repeat(81)),"");
});
test("lê o código indicado na etiqueta sem usar SKU ou o número do pedido",()=>{
  const result=readLabelTracking([word("SKU: 00123"),word("Número do pedido: 999999",0,80),word("Código de Rastreamento: BR2611304445656",0,60)]);
  assert.equal(result.barcode,"BR2611304445656");
  assert.equal(readLabelTracking([word("BR262426061724B")]).barcode,"BR262426061724B");
  assert.equal(readLabelTracking([word("SKU: 00123")]).issue,"missing");
});
test("reúne fragmentos contíguos, aceita tracking em outra linha e não escolhe entre códigos diferentes",()=>{
  const prefix="Código de Rastreamento: ";
  assert.equal(readLabelTracking([word(prefix,0),word("BR",prefix.length*5),word("262426061724B",(prefix.length+2)*5)]).barcode,"BR262426061724B");
  assert.equal(readLabelTracking([word("Tracking Number:"),word("TK00012345",0,80)]).barcode,"TK00012345");
  assert.equal(readLabelTracking([word("Código de Rastreio: BR123456789012A Código de Rastreio: BR123456789012B")]).issue,"ambiguous");
  assert.equal(readLabelTracking([word("Código de Rastreio: BR123456789012A"),word("BR123456789012A",0,80)]).barcode,"BR123456789012A");
});
test("detecta as colunas usadas nos CSVs próprios e nas planilhas convertidas",()=>{
  for(const header of ["barcode","Nº de rastreio","Número de Rastreio","Código de Barras","tracking_number","Código de Rastreamento"])
    assert.equal(staffPdfBarcodeColumn(["SKU",header,"pedido"]),1);
  assert.equal(staffPdfBarcodeColumn(["SKU","pedido"]),-1);
});
test("a associação valida apenas referências persistentes, sem URLs transitórias",()=>{
  const match={barcode:"BR123456789012A",checkedAt:Date.now(),labels:[{importId:"a".repeat(64),revision:"b".repeat(32),number:2,name:"semana.pdf"}]};
  assert.ok(validLabelOrderMatch(match));
  assert.ok(!validLabelOrderMatch({...match,labels:[{...match.labels[0],importId:"../outra"}]}));
  assert.ok(!validLabelOrderMatch({...match,labels:[{...match.labels[0],number:0}]}));
});
