#include <stdint.h>
#include <string.h>
#include <errno.h>
static int mode, starts, draws, ends, aborts;
void Reset(int value){mode=value;starts=draws=ends=aborts=0;}
int Count(int kind){return kind==0?starts:kind==1?draws:kind==2?ends:aborts;}
int StartDocW(void*dc,void*doc){starts++;if(mode==1){errno=5;return 0;}return 42;}
int StartPage(void*dc){return mode==2?0:1;}
int SetDIBitsToDevice(void*dc,int x,int y,uint32_t w,uint32_t h,int sx,int sy,uint32_t first,uint32_t lines,void*bits,void*info,uint32_t usage){draws++;return mode==3?0:(int)h;}
int StretchDIBits(void*dc,int x,int y,int w,int h,int sx,int sy,int sw,int sh,void*bits,void*info,uint32_t usage,uint32_t rop){draws++;return mode==3?0:h;}
int EndPage(void*dc){return mode==4?0:1;}
int EndDoc(void*dc){ends++;return mode==5?0:1;}
int AbortDoc(void*dc){aborts++;return 1;}
int SetStretchBltMode(void*dc,int mode){return 3;}
int SetICMMode(void*dc,int mode){return 1;}
int DeleteDC(void*dc){return 1;}
int OpenPrinterW(void*name,void**out,void*defaults){*out=(void*)1;return mode==8?0:1;}
int ClosePrinter(void*printer){return 1;}
typedef struct {uint32_t id;void*printer;void*machine;void*user;void*document;void*datatype;void*textStatus;uint32_t status,priority,position,totalPages,pagesPrinted;uint16_t submitted[8];} Job;
int GetJobW(void*printer,uint32_t id,uint32_t level,void*buffer,uint32_t length,uint32_t*needed){if(mode==7){*needed=0;errno=87;return 0;}*needed=sizeof(Job);if(!buffer){errno=122;return 0;}Job j={0};j.id=42;j.status=mode==6?0x40:0;memcpy(buffer,&j,sizeof(j));return 1;}
