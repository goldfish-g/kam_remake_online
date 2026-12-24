unit KM_WorkerThreadUtils;
{$I KaM_Remake.inc}
interface
uses
  Classes
  {$IF DEFINED(WDC) OR (FPC_FULLVERSION >= 30200)}, KM_CommonClasses, KM_WorkerThread {$ENDIF};

{$IF DEFINED(WDC) OR (FPC_FULLVERSION >= 30200)}
procedure AsyncSaveToFileAndFree(var aStream: TKMemoryStream; const aFileName: string; aWorkerThread: TKMWorkerThread);
procedure AsyncSaveToFileCompressedAndFree(var aStream: TKMemoryStream; const aFileName: string; const aMarker: string; aWorkerThread: TKMWorkerThread);
procedure AsyncSaveStreamsToFileAndFree(var aMainStream, aSubStream1, aSubStream2: TKMemoryStream; const aFileName: string;
  const aMarker1, aMarker2: string; aWorkerThread: TKMWorkerThread; aCompressNow: Boolean = False);
{$ENDIF}

implementation
{$IFDEF KMR_BROWSER}
uses
  KM_HostAPI;
{$ENDIF}


{$IF DEFINED(WDC) OR (FPC_FULLVERSION >= 30200)}
procedure AsyncSaveToFileAndFree(var aStream: TKMemoryStream; const aFileName: string; aWorkerThread: TKMWorkerThread);
var
  localStream: TKMemoryStream;
begin
  localStream := aStream;
  aStream := nil; //So caller doesn't use it by mistake

  {$IFDEF WDC}
    aWorkerThread.QueueWork(
      procedure
      begin
        try
          localStream.SaveToFile(aFileName);
        finally
          localStream.Free;
        end;
      end, 'SaveToFile');
  {$ELSE}
    try
      localStream.SaveToFile(aFileName);
    finally
      localStream.Free;
    end;
  {$ENDIF}
end;


procedure AsyncSaveToFileCompressedAndFree(var aStream: TKMemoryStream; const aFileName: string; const aMarker: string;
                                                                aWorkerThread: TKMWorkerThread);
var
  localStream: TKMemoryStream;
begin
  localStream := aStream;
  aStream := nil; //So caller doesn't use it by mistake

  {$IFDEF WDC}
    aWorkerThread.QueueWork(
      procedure
      begin
        try
          localStream.SaveToFileCompressed(aFileName, aMarker);
        finally
          localStream.Free;
        end;
      end, 'SaveToFileCompressed ' + aMarker);
  {$ELSE}
    try
      localStream.SaveToFileCompressed(aFileName, aMarker);
    finally
      localStream.Free;
    end;
  {$ENDIF}
end;


// Web port: aCompressNow is for a file whose bytes matter at once. Otherwise, in the browser, the
// page compresses the file while the game plays on (WORK.md P6.4): it is a valid save before that,
// and is what it would have been here afterwards
procedure AsyncSaveStreamsToFileAndFree(var aMainStream, aSubStream1, aSubStream2: TKMemoryStream; const aFileName: string;
  const aMarker1, aMarker2: string; aWorkerThread: TKMWorkerThread; aCompressNow: Boolean = False);
var
  localSubStream1, localSubStream2, localMainStream: TKMemoryStream;
  {$IFDEF KMR_BROWSER}
  tail: Cardinal;
  {$ENDIF}
begin
  localMainStream := aMainStream;
  localSubStream1 := aSubStream1;
  localSubStream2 := aSubStream2;
  aMainStream := nil; //So caller doesn't use it by mistake
  aSubStream1 := nil; //So caller doesn't use it by mistake
  aSubStream2 := nil; //So caller doesn't use it by mistake

  {$IFDEF WDC}
    aWorkerThread.QueueWork(
      procedure
      begin
        try
          localMainStream.AppendStream(localSubStream1, aMarker1);
          localMainStream.AppendStream(localSubStream2, aMarker2);
          localMainStream.SaveToFile(aFileName);
        finally
          localSubStream1.Free;
          localSubStream2.Free;
          localMainStream.Free;
        end;
      end, 'SaveStreamsToFile ' + aMarker1 + ' ' + aMarker2);
  {$ELSE}
    try
      localMainStream.AppendStream(localSubStream1, aMarker1);
      {$IFDEF KMR_BROWSER}
      if not aCompressNow then
      begin
        tail := localMainStream.AppendStreamUncompressed(localSubStream2, aMarker2);
        localMainStream.SaveToFile(aFileName);
        HostCompressLater(aFileName, tail);
        Exit;
      end;
      {$ENDIF}
      localMainStream.AppendStream(localSubStream2, aMarker2);
      localMainStream.SaveToFile(aFileName);
    finally
      localSubStream1.Free;
      localSubStream2.Free;
      localMainStream.Free;
    end;
  {$ENDIF}
end;
{$ENDIF}


end.

